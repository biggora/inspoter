import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Seerr widget through the real foundation — resolveWidgetData ->
// registry -> seerr/schema.ts -> connection client -> TTL cache ->
// integrationFetch -> SSRF guard — with only the edges mocked: the database
// (getResolved), the network (global fetch) and DNS.

vi.mock("node:dns", () => ({ lookup: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/services/app-connections", () => ({ getResolved: vi.fn() }));

import {
  clearIntegrationState,
  createConnectionClient,
  type ResolvedConnection,
} from "@/lib/dashboards/integrations/core/client";
import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import { probe } from "@/lib/dashboards/integrations/seerr/client";
import {
  META_BUDGET_MS,
  META_CONCURRENCY,
  resolve,
} from "@/lib/dashboards/integrations/seerr/resolver";
import { seerrConfigSchema } from "@/lib/dashboards/integrations/seerr/schema";
import type { SeerrPayload } from "@/lib/dashboards/integrations/seerr/types";
import { getResolved } from "@/lib/services/app-connections";
import { resolveWidgetData } from "@/lib/services/dashboard-widget-data";
import {
  AUTH_ME,
  ISSUE_COUNT,
  MEDIA,
  REQUEST_COUNT,
  REQUEST_COUNT_OVERSEERR,
  REQUEST_PAGE,
  STATUS,
} from "./fixtures";

const API_KEY = "seerr-test-key";

const CONNECTION: ResolvedConnection = {
  id: "conn-seerr",
  workspaceId: "ws-1",
  app: "SEERR",
  label: "Requests",
  baseUrl: "http://seerr.lan:5055",
  publicUrl: "https://requests.example.com",
  allowInsecureTls: false,
  revision: 1,
  secret: { apiKey: API_KEY },
};

const widget = (id: string, config: Record<string, unknown> = {}) => ({
  id,
  kind: "SEERR" as const,
  config: { connectionId: "conn-seerr", ...config } as never,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** Answers like Seerr, by path. Tests override single paths via `routes`. */
type Route = (url: URL) => Response | Promise<Response>;
let routes: Record<string, Route>;

function defaultRoutes(): Record<string, Route> {
  return {
    "/api/v1/request/count": () => json(REQUEST_COUNT),
    "/api/v1/issue/count": () => json(ISSUE_COUNT),
    "/api/v1/request": () => json(REQUEST_PAGE),
    "/api/v1/auth/me": () => json(AUTH_ME),
    "/api/v1/status": () => json(STATUS),
  };
}

/** The fixture title for /movie/{id} or /tv/{id}. */
function mediaResponse(url: URL): Response {
  const [, type, id] = /\/(movie|tv)\/(\d+)$/.exec(url.pathname) ?? [];
  const body = MEDIA[`${type}/${id}`];
  // An unknown TMDB id is a 500 on Seerr, not a 404.
  return body
    ? json(body)
    : json({ message: "Unable to retrieve movie." }, 500);
}

function route(url: URL): Response | Promise<Response> {
  const exact = routes[url.pathname];
  if (exact) return exact(url);
  const media = /^\/api\/v1\/(movie|tv)\/\d+$/.exec(url.pathname);
  if (media) return (routes[`${media[1]}/*`] ?? mediaResponse)(url);
  return new Response("not found", { status: 404 });
}

type FetchCall = [URL, { method?: string; headers: Record<string, string> }];

describe("Seerr widget", () => {
  const getResolvedMock = vi.mocked(getResolved);
  let fetchMock: ReturnType<typeof vi.fn>;
  const calls = () => fetchMock.mock.calls as FetchCall[];
  const paths = () => calls().map(([url]) => new URL(String(url)).pathname);

  beforeEach(() => {
    clearIntegrationState();
    routes = defaultRoutes();
    getResolvedMock.mockReset();
    getResolvedMock.mockResolvedValue(CONNECTION);
    fetchMock = vi.fn(async (url: URL) => route(new URL(String(url))));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function payload(config: Record<string, unknown> = {}) {
    const data = await resolveWidgetData("ws-1", [widget("w1", config)]);
    return data.w1 as { kind: "SEERR"; data: SeerrPayload };
  }

  describe("config", () => {
    it("parses an empty config to the documented defaults", () => {
      expect(seerrConfigSchema.parse({})).toEqual({
        connectionId: null,
        counts: ["pending", "approved", "processing", "completed"],
        showIssues: false,
        showRequests: true,
        statusFilter: "all",
        sort: "added",
        limit: 5,
        showPosters: true,
        showRequester: true,
      });
    });

    it("rejects out-of-range and unknown values, strips unknown keys", () => {
      expect(seerrConfigSchema.safeParse({ limit: 11 }).success).toBe(false);
      expect(seerrConfigSchema.safeParse({ limit: 0 }).success).toBe(false);
      expect(
        seerrConfigSchema.safeParse({ statusFilter: "declined" }).success,
      ).toBe(false);
      expect(seerrConfigSchema.safeParse({ counts: ["bogus"] }).success).toBe(
        false,
      );
      const parsed = seerrConfigSchema.parse({
        apiKey: "should-not-be-stored",
        counts: ["tv", "tv", "pending"],
      });
      expect(parsed).not.toHaveProperty("apiKey");
      expect(parsed.counts).toEqual(["tv", "pending"]);
    });
  });

  describe("payload", () => {
    it("maps counts and the recent requests, with titles, posters and badges", async () => {
      const { data } = await payload();

      expect(data.counts).toEqual(REQUEST_COUNT);
      expect(data.countFields).toEqual([
        "pending",
        "approved",
        "processing",
        "completed",
      ]);
      expect(data.openIssues).toBeNull();
      expect(data.requestsTotal).toBe(23);
      expect(data.showPosters).toBe(true);
      expect(data.appUrl).toBe("https://requests.example.com");
      expect(data.requests).toEqual([
        {
          id: 301,
          mediaType: "movie",
          tmdbId: 603,
          title: "The Matrix",
          year: 1999,
          posterPath: "/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg",
          requester: "Alex",
          requestedAt: "2026-12-10T20:00:00.000Z",
          is4k: false,
          badge: "pending",
          href: "https://requests.example.com/movie/603",
        },
        {
          id: 300,
          mediaType: "tv",
          tmdbId: 1399,
          title: "Game of Thrones",
          year: 2011,
          posterPath: "/1XS1oqL89opfnbLl8WnZY1O1uJx.jpg",
          requester: "Sam",
          requestedAt: "2026-12-09T08:30:00.000Z",
          is4k: false,
          badge: "partial",
          href: "https://requests.example.com/tv/1399",
        },
        {
          id: 299,
          mediaType: "movie",
          tmdbId: 7869,
          title: "A Movie",
          year: null,
          posterPath: null,
          requester: null,
          requestedAt: "2026-12-01T12:00:00.000Z",
          is4k: true,
          // 4K request: status4k (5), not status (1).
          badge: "available",
          href: "https://requests.example.com/movie/7869",
        },
        {
          id: 298,
          mediaType: "tv",
          tmdbId: 7869,
          title: "A Series",
          year: 2004,
          // A full URL from upstream is dropped, never forwarded.
          posterPath: null,
          requester: "Alex",
          requestedAt: "2026-11-30T12:00:00.000Z",
          is4k: false,
          badge: "downloading",
          href: "https://requests.example.com/tv/7869",
        },
        {
          id: 297,
          mediaType: "movie",
          tmdbId: 603,
          title: "The Matrix",
          year: 1999,
          posterPath: "/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg",
          requester: "Sam",
          requestedAt: "2026-11-29T12:00:00.000Z",
          is4k: false,
          badge: "declined",
          href: "https://requests.example.com/movie/603",
        },
      ]);
    });

    it("carries no secret, no private user field and no upstream noise", async () => {
      const text = JSON.stringify(await payload({ showIssues: true }));
      for (const leak of [
        API_KEY,
        "@example.invalid",
        "TOKEN-DO-NOT-LEAK",
        "avatar",
        "overview",
        "credits",
        "evil.example",
        "seerr.lan",
        "HD-1080p",
      ]) {
        expect(text).not.toContain(leak);
      }
    });

    it("shows `available` semantics for Overseerr, which has no `completed`", async () => {
      routes["/api/v1/request/count"] = () => json(REQUEST_COUNT_OVERSEERR);
      const { data } = await payload();
      expect(data.counts).toMatchObject({ available: 5, completed: null });
    });

    it("honours the display options: issues on, posters and requester off, smaller limit", async () => {
      const { data } = await payload({
        counts: ["total", "tv"],
        showIssues: true,
        showPosters: false,
        showRequester: false,
        limit: 2,
      });
      expect(data.countFields).toEqual(["total", "tv"]);
      expect(data.openIssues).toBe(2);
      expect(data.showPosters).toBe(false);
      expect(data.requests).toHaveLength(2);
      for (const item of data.requests as { posterPath: unknown }[]) {
        expect(item).toMatchObject({ posterPath: null, requester: null });
      }
    });

    it("makes no call for a switched-off section", async () => {
      const { data } = await payload({ counts: [], showRequests: false });
      expect(data).toMatchObject({
        counts: null,
        openIssues: null,
        requests: null,
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("says so when no request matches the filter", async () => {
      routes["/api/v1/request"] = () =>
        json({ pageInfo: { results: 0 }, results: [] });
      const { data } = await payload();
      expect(data.requests).toEqual([]);
      expect(data.requestsTotal).toBe(0);
    });

    it("links to the server address when the connection has no public URL", async () => {
      getResolvedMock.mockResolvedValue({ ...CONNECTION, publicUrl: null });
      const { data } = await payload({ limit: 1 });
      expect(data.appUrl).toBe("http://seerr.lan:5055");
      expect(data.requests).toMatchObject([
        { href: "http://seerr.lan:5055/movie/603" },
      ]);
    });
  });

  describe("requests to Seerr", () => {
    it("GETs only allowlisted paths with the key in a header, never X-API-User", async () => {
      await payload({
        showIssues: true,
        statusFilter: "pending",
        sort: "modified",
      });
      await probe(createConnectionClient(CONNECTION));

      const allowed =
        /^\/api\/v1\/(request|request\/count|issue\/count|auth\/me|status|movie\/\d+|tv\/\d+)$/;
      for (const [url, init] of calls()) {
        const parsed = new URL(String(url));
        expect(parsed.pathname).toMatch(allowed);
        expect(init.method ?? "GET").toBe("GET");
        expect(init.headers["X-Api-Key"]).toBe(API_KEY);
        expect(
          Object.keys(init.headers).map((h) => h.toLowerCase()),
        ).not.toContain("x-api-user");
        expect(parsed.search).not.toContain(API_KEY);
      }

      const list = calls()
        .map(([url]) => new URL(String(url)))
        .find((url) => url.pathname === "/api/v1/request");
      expect(Object.fromEntries(list!.searchParams)).toEqual({
        take: "10",
        skip: "0",
        sort: "modified",
        filter: "pending",
      });
    });

    it("looks each distinct title up once (by type and id) and caches it for the next poll", async () => {
      await payload();
      const lookups = paths().filter((p) => /\/(movie|tv)\//.test(p));
      // 5 rows, 4 distinct (type, id): 603 twice; 7869 as movie and as tv.
      expect(lookups.sort()).toEqual([
        "/api/v1/movie/603",
        "/api/v1/movie/7869",
        "/api/v1/tv/1399",
        "/api/v1/tv/7869",
      ]);

      fetchMock.mockClear();
      clearListCacheOnly();
      await payload();
      expect(paths().filter((p) => /\/(movie|tv)\//.test(p))).toEqual([]);
    });

    it("serves two widgets on one connection from one set of calls", async () => {
      await resolveWidgetData("ws-1", [
        widget("w1"),
        widget("w2", { limit: 2, counts: ["total"] }),
      ]);
      expect(paths().filter((p) => p === "/api/v1/request/count")).toHaveLength(
        1,
      );
      expect(paths().filter((p) => p === "/api/v1/request")).toHaveLength(1);
    });

    it("never runs more than the concurrency cap of title lookups at once", async () => {
      const many = Array.from({ length: 10 }, (_, i) => ({
        id: 400 + i,
        status: 1,
        type: "movie",
        createdAt: "2026-12-10T00:00:00.000Z",
        media: { tmdbId: 9000 + i, mediaType: "movie", status: 2 },
      }));
      routes["/api/v1/request"] = () =>
        json({ pageInfo: { results: 10 }, results: many });
      let active = 0;
      let peak = 0;
      routes["movie/*"] = async (url) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        active -= 1;
        const id = Number(url.pathname.split("/").pop());
        return json({ id, title: `Title ${id}`, releaseDate: "2020-01-01" });
      };

      const { data } = await payload({ limit: 10 });
      expect(peak).toBeLessThanOrEqual(META_CONCURRENCY);
      expect(data.requests).toHaveLength(10);
      expect((data.requests as { title: string }[])[9].title).toBe(
        "Title 9009",
      );
    });
  });

  // The list's own cache entry expires after 30 s; titles stay for 24 h.
  function clearListCacheOnly() {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 31_000);
  }

  describe("degraded answers", () => {
    it("leaves a row untitled when its lookup fails, without failing the widget", async () => {
      routes["movie/*"] = () =>
        json({ message: "Unable to retrieve movie." }, 500);
      const { data } = await payload({ limit: 1 });
      expect(data.requests).toMatchObject([
        {
          tmdbId: 603,
          title: null,
          year: null,
          posterPath: null,
          badge: "pending",
        },
      ]);
    });

    it("stops waiting for titles at the budget and fills them in on the next poll", async () => {
      vi.useFakeTimers();
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      routes["movie/*"] = async (url) => {
        await gate;
        return mediaResponse(url);
      };
      // Only movie lookups hang; the series title arrives immediately.
      const pending = payload({ limit: 2 });
      await vi.advanceTimersByTimeAsync(META_BUDGET_MS + 1);
      const { data } = await pending;
      expect(data.requests).toMatchObject([
        { tmdbId: 603, title: null },
        { tmdbId: 1399, title: "Game of Thrones" },
      ]);

      // The hung lookup completes in the background and lands in the cache.
      release();
      await vi.advanceTimersByTimeAsync(0);
      fetchMock.mockClear();
      const next = await payload({ limit: 2 });
      expect(next.data.requests).toMatchObject([
        { tmdbId: 603, title: "The Matrix" },
        { tmdbId: 1399, title: "Game of Thrones" },
      ]);
      expect(paths().filter((p) => /\/(movie|tv)\//.test(p))).toEqual([]);
    });

    it("shows counts when the list fails, and the list when the counts fail", async () => {
      routes["/api/v1/request"] = () => new Response("", { status: 500 });
      expect((await payload()).data).toMatchObject({
        counts: REQUEST_COUNT,
        requests: "unavailable",
        requestsTotal: null,
      });

      clearIntegrationState();
      routes = defaultRoutes();
      routes["/api/v1/request/count"] = () => json({ total: "many" });
      const { data } = await payload();
      expect(data.counts).toBe("unavailable");
      expect(data.requests).toHaveLength(5);
    });

    it("marks open issues unavailable alone when only that call fails", async () => {
      routes["/api/v1/issue/count"] = () => new Response("", { status: 502 });
      const { data } = await payload({ showIssues: true });
      expect(data.openIssues).toBe("unavailable");
      expect(data.counts).toEqual(REQUEST_COUNT);
    });
  });

  describe("error codes", () => {
    it("maps a rejected key (403) to AUTH_FAILED and stops calling", async () => {
      fetchMock.mockImplementation(async () =>
        json({ message: "You do not have permission" }, 403),
      );
      const first = await resolveWidgetData("ws-1", [widget("w1")]);
      const callsAfterFirst = fetchMock.mock.calls.length;
      const second = await resolveWidgetData("ws-1", [widget("w1")]);

      expect(first.w1).toMatchObject({ code: "AUTH_FAILED" });
      expect(second.w1).toMatchObject({ code: "AUTH_FAILED" });
      expect(JSON.stringify(first)).not.toContain("permission");
      expect(fetchMock.mock.calls.length).toBe(callsAfterFirst);
    });

    it.each([
      [
        "an unreachable host",
        () => Promise.reject(new TypeError("fetch failed")),
        "UNREACHABLE",
      ],
      [
        "a server error on every call",
        async () => new Response("", { status: 500 }),
        "BAD_RESPONSE",
      ],
      ["a non-JSON body", async () => new Response("pong"), "BAD_RESPONSE"],
      [
        "a login page instead of JSON",
        async () =>
          new Response("<html/>", { headers: { "content-type": "text/html" } }),
        "SSO_REDIRECT",
      ],
      [
        "a redirect to an SSO host",
        async () =>
          new Response(null, {
            status: 302,
            headers: { location: "https://auth.example.org/login" },
          }),
        "SSO_REDIRECT",
      ],
    ])("maps %s to %s", async (_label, respond, code) => {
      fetchMock.mockImplementation(respond);
      const data = await resolveWidgetData("ws-1", [widget("w1")]);
      expect(data.w1).toMatchObject({ code });
    });

    it("reports a malformed count document as BAD_RESPONSE when it is the only section", async () => {
      routes["/api/v1/request/count"] = () => json([1, 2, 3]);
      const data = await resolveWidgetData("ws-1", [
        widget("w1", { showRequests: false }),
      ]);
      expect(data.w1).toMatchObject({ code: "BAD_RESPONSE" });
    });

    it("asks for a connection when none is chosen, without any request", async () => {
      const data = await resolveWidgetData("ws-1", [
        widget("w1", { connectionId: null }),
      ]);
      expect(data.w1).toEqual({ kind: "SEERR", data: null });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("reports another app's connection as CONNECTION_NOT_FOUND", async () => {
      getResolvedMock.mockResolvedValue({ ...CONNECTION, app: "RADARR" });
      const data = await resolveWidgetData("ws-1", [widget("w1")]);
      expect(data.w1).toMatchObject({ code: "CONNECTION_NOT_FOUND" });
    });
  });

  describe("probe", () => {
    it("proves the key with /auth/me and reads the version from /status", async () => {
      await expect(probe(createConnectionClient(CONNECTION))).resolves.toEqual({
        version: "3.5.2",
        authVerified: true,
      });
      expect(paths().sort()).toEqual(["/api/v1/auth/me", "/api/v1/status"]);
    });

    it("fails with AUTH_FAILED on a wrong key, even though /status is public", async () => {
      routes["/api/v1/auth/me"] = () => json({ message: "denied" }, 403);
      await expect(
        probe(createConnectionClient(CONNECTION)),
      ).rejects.toMatchObject({ code: "AUTH_FAILED" });
    });

    it("rejects a /auth/me answer that is not a user", async () => {
      routes["/api/v1/auth/me"] = () => json({ ok: true });
      await expect(
        probe(createConnectionClient(CONNECTION)),
      ).rejects.toBeInstanceOf(IntegrationError);
    });
  });

  it("resolves directly with a parsed config (module level)", async () => {
    const data = await resolve(
      createConnectionClient(CONNECTION),
      seerrConfigSchema.parse({ limit: 1, counts: [] }),
    );
    expect(data.counts).toBeNull();
    expect(data.requests).toHaveLength(1);
  });
});
