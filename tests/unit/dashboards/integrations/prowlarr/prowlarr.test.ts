import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Prowlarr widget driven through the real foundation — resolveWidgetData
// -> the registered schema and resolver -> connection client -> TTL cache ->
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
import {
  probe,
  windowStart,
} from "@/lib/dashboards/integrations/prowlarr/client";
import { prowlarrConfigSchema } from "@/lib/dashboards/integrations/prowlarr/schema";
import type { ProwlarrPayload } from "@/lib/dashboards/integrations/prowlarr/types";
import { getResolved } from "@/lib/services/app-connections";
import { resolveWidgetData } from "@/lib/services/dashboard-widget-data";
import {
  HEALTH,
  INDEXER_STATS,
  INDEXER_STATUS,
  INDEXERS,
  SECRET_SENTINEL,
  SYSTEM_STATUS,
} from "./fixtures";

const CONNECTION: ResolvedConnection = {
  id: "conn-p",
  workspaceId: "ws-1",
  app: "PROWLARR",
  label: "Indexers",
  baseUrl: "http://nas.lan:9696/prowlarr/",
  publicUrl: "https://prowlarr.example.com",
  allowInsecureTls: false,
  revision: 1,
  secret: { apiKey: "prowlarr-test-key" },
};

const NOW = new Date("2026-12-11T12:00:00Z");

type Route = () => Response | Promise<Response>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const DEFAULT_ROUTES: Record<string, Route> = {
  "/prowlarr/api/v1/indexer": () => json(INDEXERS),
  "/prowlarr/api/v1/indexerstatus": () => json(INDEXER_STATUS),
  "/prowlarr/api/v1/indexerstats": () => json(INDEXER_STATS),
  "/prowlarr/api/v1/health": () => json(HEALTH),
  "/prowlarr/api/v1/system/status": () => json(SYSTEM_STATUS),
};

const widget = (id: string, config: Record<string, unknown> = {}) => ({
  id,
  kind: "PROWLARR" as const,
  config: { connectionId: "conn-p", ...config } as never,
});

describe("Prowlarr widget", () => {
  const getResolvedMock = vi.mocked(getResolved);
  let routes: Record<string, Route>;
  let fetchMock: ReturnType<typeof vi.fn>;

  const calls = () => fetchMock.mock.calls.map(([url]) => new URL(String(url)));
  const callsTo = (path: string) =>
    calls().filter((url) => url.pathname === `/prowlarr/api/v1/${path}`);

  async function resolveOne(config: Record<string, unknown> = {}) {
    const data = await resolveWidgetData("ws-1", [widget("w1", config)]);
    return data.w1 as { kind: "PROWLARR"; data: ProwlarrPayload };
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    clearIntegrationState();
    getResolvedMock.mockReset();
    getResolvedMock.mockResolvedValue(CONNECTION);
    routes = { ...DEFAULT_ROUTES };
    fetchMock = vi.fn(async (url: URL | string) => {
      const route = routes[new URL(String(url)).pathname];
      return route ? route() : new Response("Not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe("payload", () => {
    it("counts indexers: a switched-off indexer is disabled even when blocked", async () => {
      const { data } = await resolveOne();

      expect(data.counts).toEqual({
        total: 5,
        enabled: 3,
        disabled: 2,
        failing: 1,
      });
      const states = Object.fromEntries(
        data.indexers.map((indexer) => [indexer.name, indexer.state]),
      );
      expect(states).toEqual({
        "Alpha Tracker": "healthy",
        "Bravo Index": "failing",
        "charlie-nzb": "healthy",
        "Delta Torrents": "disabled",
        "Echo Search": "disabled",
      });
    });

    it("sorts failing, then disabled, then healthy, then by name", async () => {
      const { data } = await resolveOne();

      expect(data.indexers.map((indexer) => indexer.name)).toEqual([
        "Bravo Index",
        "Delta Torrents",
        "Echo Search",
        "Alpha Tracker",
        "charlie-nzb",
      ]);
      expect(data.indexers[0]).toEqual({
        id: 2,
        name: "Bravo Index",
        state: "failing",
        protocol: "torrent",
        privacy: "semiPrivate",
        disabledUntil: "2026-12-11T12:30:00Z",
        queries: 30,
        grabs: 0,
        failedQueries: 30,
        avgResponseMs: 1800,
      });
      // A disabled indexer's stale block row does not leak a "blocked until".
      expect(data.indexers[2]).toMatchObject({
        name: "Echo Search",
        disabledUntil: null,
      });
    });

    it("sums the window's stats and attaches each indexer's own numbers", async () => {
      const { data } = await resolveOne();

      expect(data.stats).toEqual({
        window: "7d",
        queries: 150,
        grabs: 9,
        failedQueries: 34,
        failedGrabs: 1,
      });
      // An indexer with no history in the window reads as zero, not unknown.
      expect(
        data.indexers.find((indexer) => indexer.name === "charlie-nzb"),
      ).toMatchObject({
        protocol: "usenet",
        queries: 0,
        grabs: 0,
        avgResponseMs: null,
      });
    });

    it("counts health errors and warnings, errors first, three at most, trimmed", async () => {
      const { data } = await resolveOne();

      expect(data.health?.errors).toBe(1);
      expect(data.health?.warnings).toBe(2);
      expect(data.health?.items.map((item) => item.level)).toEqual([
        "error",
        "warning",
        "warning",
      ]);
      expect(data.health?.items[0].message).toHaveLength(200);
      expect(data.health?.items[0].message.endsWith("…")).toBe(true);
    });

    it("carries the version and a browser link, and nothing optional is missing", async () => {
      const { data } = await resolveOne();

      expect(data.version).toBe("3.1.0.5799");
      expect(data.appUrl).toBe("https://prowlarr.example.com");
      expect(data.unavailable).toEqual([]);
      expect(data.indexersMatched).toBe(5);
    });

    it("never forwards indexer credentials or other upstream fields", async () => {
      const result = await resolveWidgetData("ws-1", [widget("w1")]);
      const serialized = JSON.stringify(result);

      expect(serialized).not.toContain(SECRET_SENTINEL);
      expect(serialized).not.toContain("prowlarr-test-key");
      expect(serialized).not.toContain('"fields"');
      expect(serialized).not.toContain("tracker-1.example");
      for (const indexer of (result.w1 as { data: ProwlarrPayload }).data
        .indexers) {
        expect(Object.keys(indexer).sort()).toEqual([
          "avgResponseMs",
          "disabledUntil",
          "failedQueries",
          "grabs",
          "id",
          "name",
          "privacy",
          "protocol",
          "queries",
          "state",
        ]);
      }
    });

    it("lists only failing and disabled indexers for 'attention', cut to the limit", async () => {
      const { data } = await resolveOne({ indexerList: "attention", limit: 2 });

      expect(data.indexers.map((indexer) => indexer.name)).toEqual([
        "Bravo Index",
        "Delta Torrents",
      ]);
      expect(data.indexersMatched).toBe(3);
      // The counts still cover every indexer.
      expect(data.counts.total).toBe(5);
    });

    it("lists nothing for 'none'", async () => {
      const { data } = await resolveOne({ indexerList: "none" });
      expect(data.indexers).toEqual([]);
      expect(data.indexersMatched).toBe(0);
    });

    it("shapes an instance with no indexers", async () => {
      routes["/prowlarr/api/v1/indexer"] = () => json([]);
      routes["/prowlarr/api/v1/indexerstatus"] = () => json([]);
      routes["/prowlarr/api/v1/indexerstats"] = () => json({ indexers: [] });

      const { data } = await resolveOne();

      expect(data.counts).toEqual({
        total: 0,
        enabled: 0,
        disabled: 0,
        failing: 0,
      });
      expect(data.indexers).toEqual([]);
      expect(data.stats?.queries).toBe(0);
    });

    it("tolerates missing optional fields and unknown enum values", async () => {
      routes["/prowlarr/api/v1/indexer"] = () =>
        json([
          { id: 9, name: null, protocol: "carrier-pigeon", extra: { a: 1 } },
        ]);
      routes["/prowlarr/api/v1/indexerstatus"] = () =>
        json([{ indexerId: 9, disabledTill: null }]);

      const { data } = await resolveOne();

      expect(data.indexers[0]).toMatchObject({
        id: 9,
        name: "#9",
        state: "failing",
        protocol: "unknown",
        privacy: "unknown",
        disabledUntil: null,
      });
    });
  });

  describe("requests", () => {
    it("sends the key as X-Api-Key under the base path, never as a query", async () => {
      await resolveOne();

      expect(fetchMock).toHaveBeenCalledTimes(5);
      for (const [url, init] of fetchMock.mock.calls as [
        URL,
        { method?: string; headers: Record<string, string> },
      ][]) {
        expect(url.origin).toBe("http://nas.lan:9696");
        expect(url.pathname.startsWith("/prowlarr/api/v1/")).toBe(true);
        expect(url.search.toLowerCase()).not.toContain("apikey");
        expect(init.method ?? "GET").toBe("GET");
        expect(init.headers["X-Api-Key"]).toBe("prowlarr-test-key");
      }
    });

    it("asks for stats from the window's start, and omits it for 'all'", async () => {
      await resolveOne({ statsWindow: "24h" });
      await resolveOne({ statsWindow: "all" });

      const [day, all] = callsTo("indexerstats");
      expect(day.searchParams.get("startDate")).toBe(
        "2026-12-10T12:00:00.000Z",
      );
      expect(all.searchParams.has("startDate")).toBe(false);
      expect(windowStart("7d", NOW.getTime())?.toISOString()).toBe(
        "2026-12-04T12:00:00.000Z",
      );
      expect(windowStart("all", NOW.getTime())).toBeNull();
    });

    it("serves two widgets from one call per endpoint; another window adds one stats call", async () => {
      await resolveWidgetData("ws-1", [
        widget("w1"),
        widget("w2", { indexerList: "attention", limit: 1 }),
      ]);
      expect(fetchMock).toHaveBeenCalledTimes(5);

      await resolveWidgetData("ws-1", [widget("w3", { statsWindow: "30d" })]);
      expect(fetchMock).toHaveBeenCalledTimes(6);
      expect(callsTo("indexerstats")).toHaveLength(2);
    });

    it("skips the stats and health calls when the widget hides them", async () => {
      const { data } = await resolveOne({
        showStats: false,
        showHealth: false,
      });

      expect(callsTo("indexerstats")).toHaveLength(0);
      expect(callsTo("health")).toHaveLength(0);
      expect(data.stats).toBeNull();
      expect(data.health).toBeNull();
      expect(data.unavailable).toEqual([]);
      expect(data.indexers[0].queries).toBeNull();
    });
  });

  describe("failures", () => {
    it("keeps the tile when stats or health fail, and says which block is missing", async () => {
      routes["/prowlarr/api/v1/indexerstats"] = () =>
        new Response("", { status: 500 });
      routes["/prowlarr/api/v1/health"] = () =>
        new Response("<html>gateway</html>", {
          headers: { "content-type": "text/html" },
        });

      const { data } = await resolveOne();

      expect(data.stats).toBeNull();
      expect(data.health).toBeNull();
      expect(data.unavailable).toEqual(["stats", "health"]);
      expect(data.counts.total).toBe(5);
      expect(data.indexers[0].queries).toBeNull();
    });

    it("keeps the tile without a version when /system/status fails", async () => {
      routes["/prowlarr/api/v1/system/status"] = () =>
        new Response("", { status: 503 });
      const { data } = await resolveOne();
      expect(data.version).toBeNull();
      expect(data.counts.total).toBe(5);
    });

    it("fails the widget when the indexer list fails", async () => {
      routes["/prowlarr/api/v1/indexer"] = () =>
        new Response("", { status: 500 });
      const data = await resolveWidgetData("ws-1", [widget("w1")]);
      expect(data.w1).toMatchObject({ code: "BAD_RESPONSE" });
    });

    it("fails the widget when the block status fails", async () => {
      routes["/prowlarr/api/v1/indexerstatus"] = () =>
        new Response("", { status: 502 });
      const data = await resolveWidgetData("ws-1", [widget("w1")]);
      expect(data.w1).toMatchObject({ code: "BAD_RESPONSE" });
    });

    it("treats JSON of the wrong shape as BAD_RESPONSE", async () => {
      routes["/prowlarr/api/v1/indexer"] = () => json({ records: [] });
      const data = await resolveWidgetData("ws-1", [widget("w1")]);
      expect(data.w1).toMatchObject({ code: "BAD_RESPONSE" });
    });

    it("maps a rejected key to AUTH_FAILED and stops calling the app", async () => {
      fetchMock.mockImplementation(
        async () =>
          new Response(JSON.stringify({ message: "Unauthorized" }), {
            status: 401,
          }),
      );

      const first = await resolveWidgetData("ws-1", [widget("w1")]);
      const callsAfterFirst = fetchMock.mock.calls.length;
      const second = await resolveWidgetData("ws-1", [
        widget("w2", { statsWindow: "30d" }),
      ]);

      expect(first.w1).toMatchObject({ code: "AUTH_FAILED" });
      expect(second.w2).toMatchObject({ code: "AUTH_FAILED" });
      expect(JSON.stringify(first)).not.toContain("Unauthorized");
      // Latched: the second refresh, even for a new resource, calls nothing.
      expect(fetchMock.mock.calls.length).toBe(callsAfterFirst);
    });

    it.each([
      ["403", async () => new Response("", { status: 403 }), "AUTH_FAILED"],
      ["404", async () => new Response("", { status: 404 }), "BAD_RESPONSE"],
      [
        "an unreachable host",
        () => Promise.reject(new TypeError("fetch failed")),
        "UNREACHABLE",
      ],
      [
        "an SSO redirect",
        async () =>
          new Response(null, {
            status: 302,
            headers: { location: "https://auth.example.org/authorize" },
          }),
        "SSO_REDIRECT",
      ],
    ])("maps %s to %s", async (_label, respond, code) => {
      fetchMock.mockImplementation(respond);
      const data = await resolveWidgetData("ws-1", [widget("w1")]);
      expect(data.w1).toMatchObject({ code });
    });
  });

  describe("probe", () => {
    it("proves the key with /system/status and returns the version", async () => {
      await expect(probe(createConnectionClient(CONNECTION))).resolves.toEqual({
        version: "3.1.0.5799",
        authVerified: true,
      });
      const [url, init] = fetchMock.mock.calls[0] as [
        URL,
        { headers: Record<string, string> },
      ];
      expect(String(url)).toBe(
        "http://nas.lan:9696/prowlarr/api/v1/system/status",
      );
      expect(init.headers["X-Api-Key"]).toBe("prowlarr-test-key");
    });

    it("rejects a wrong key with AUTH_FAILED", async () => {
      routes["/prowlarr/api/v1/system/status"] = () =>
        new Response("", { status: 401 });
      await expect(
        probe(createConnectionClient(CONNECTION)),
      ).rejects.toMatchObject({ code: "AUTH_FAILED" });
    });
  });

  describe("config", () => {
    it("parses an empty config to the defaults", () => {
      expect(prowlarrConfigSchema.parse({})).toEqual({
        connectionId: null,
        indexerList: "all",
        limit: 5,
        showStats: true,
        statsWindow: "7d",
        showHealth: true,
      });
    });

    it.each([
      [{ limit: 0 }],
      [{ limit: 21 }],
      [{ statsWindow: "1y" }],
      [{ indexerList: "some" }],
      [{ showStats: "yes" }],
    ])("rejects %j", (config) => {
      expect(prowlarrConfigSchema.safeParse(config).success).toBe(false);
    });

    it("drops unknown keys, so nothing but options is stored", () => {
      expect(
        prowlarrConfigSchema.parse({ apiKey: "x", limit: 20 }),
      ).not.toHaveProperty("apiKey");
    });
  });
});
