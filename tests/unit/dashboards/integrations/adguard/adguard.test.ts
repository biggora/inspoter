import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// AdGuard Home through the real foundation — resolveWidgetData ->
// resolveIntegrationWidget -> registry (our schema.ts and resolver.ts) ->
// connection client -> TTL cache / auth latch -> integrationFetch -> SSRF
// guard — with only the edges mocked: the database (getResolved), the network
// (global fetch) and DNS. No registry mock: the app's own registration is
// what is under test.

vi.mock("node:dns", () => ({ lookup: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/services/app-connections", () => ({ getResolved: vi.fn() }));

import {
  clearIntegrationState,
  createConnectionClient,
  type ResolvedConnection,
} from "@/lib/dashboards/integrations/core/client";
import { probe } from "@/lib/dashboards/integrations/adguard/client";
import { adguardConfigSchema } from "@/lib/dashboards/integrations/adguard/schema";
import { getResolved } from "@/lib/services/app-connections";
import { resolveWidgetData } from "@/lib/services/dashboard-widget-data";
import {
  STATS,
  STATS_CONFIG,
  STATS_CONFIG_DISABLED,
  STATS_ONE_HOUR,
  STATUS,
  STATUS_PAUSED,
} from "./fixtures";

const CONNECTION: ResolvedConnection = {
  id: "conn-1",
  workspaceId: "ws-1",
  app: "ADGUARD",
  label: "Home DNS",
  baseUrl: "http://dns.lan:8080/adguard",
  publicUrl: "https://dns.example.com",
  allowInsecureTls: false,
  revision: 1,
  secret: { username: "inspoter", password: "pa:ss wörd" },
};
const BASIC = `Basic ${Buffer.from("inspoter:pa:ss wörd", "utf8").toString("base64")}`;

const widget = (id: string, config: Record<string, unknown> = {}) => ({
  id,
  kind: "ADGUARD" as const,
  config: { connectionId: "conn-1", ...config } as never,
});

type Route = (url: URL) => Response | Promise<Response>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** Answers by path, like a live AdGuard Home. */
function adguard(overrides: Record<string, Route> = {}): Route {
  const routes: Record<string, Route> = {
    "/adguard/control/status": () => json(STATUS),
    "/adguard/control/stats": () => json(STATS),
    "/adguard/control/stats/config": () => json(STATS_CONFIG),
    ...overrides,
  };
  return (url) =>
    routes[url.pathname]?.(url) ?? new Response("", { status: 404 });
}

describe("AdGuard Home widget: connection -> fetch -> cache -> payload", () => {
  const getResolvedMock = vi.mocked(getResolved);
  let fetchMock: ReturnType<typeof vi.fn>;
  const calls = () =>
    fetchMock.mock.calls.map(([url]) => {
      const u = new URL(String(url));
      return u.pathname + u.search;
    });
  const serve = (route: Route) =>
    fetchMock.mockImplementation(async (url: URL) =>
      route(new URL(String(url))),
    );

  beforeEach(() => {
    clearIntegrationState();
    getResolvedMock.mockReset();
    getResolvedMock.mockResolvedValue(CONNECTION);
    fetchMock = vi.fn();
    serve(adguard());
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reads status, stats and stats config with Basic auth under the base path", async () => {
    const data = await resolveWidgetData("ws-1", [widget("w1")]);

    expect(calls()).toEqual([
      "/adguard/control/status",
      "/adguard/control/stats/config",
      "/adguard/control/stats",
    ]);
    for (const [url, init] of fetchMock.mock.calls as [
      URL,
      { headers: Record<string, string>; method?: string },
    ][]) {
      expect(String(url)).toMatch(
        /^http:\/\/dns\.lan:8080\/adguard\/control\//,
      );
      expect(init.headers.Authorization).toBe(BASIC);
      expect(init.method ?? "GET").toBe("GET");
    }
    expect(JSON.stringify(data)).not.toContain("wörd");
    expect(JSON.stringify(data)).not.toContain(BASIC);
  });

  it("shapes the payload: totals, blocked share, defaults for lists and graph", async () => {
    const { w1 } = await resolveWidgetData("ws-1", [widget("w1")]);
    expect(w1).toMatchObject({ kind: "ADGUARD" });
    const data = (w1 as unknown as { data: Record<string, unknown> }).data;

    expect(data).toMatchObject({
      version: "v1.0.1",
      protection: { enabled: true, pausedForMs: null },
      statsEnabled: true,
      window: { unit: "hours", points: 24 },
      windowFallback: false,
      totals: {
        queries: 10_000,
        // filters + Safe Browsing + Parental; Safe Search is not a block
        blocked: 1_540,
        blockedByFilter: 1_500,
        blockedSafeBrowsing: 30,
        blockedParental: 10,
        safeSearchEnforced: 20,
        blockedPercent: 15.4,
      },
      // defaults: graph and top blocked on, clients and queried off
      topQueried: null,
      topClients: null,
      link: "https://dns.example.com",
    });
    expect(
      (data.totals as { avgProcessingMs: number }).avgProcessingMs,
    ).toBeCloseTo(7.6);
    const series = data.series as { queries: number[]; blocked: number[] };
    expect(series.queries).toHaveLength(24);
    expect(series.blocked[5]).toBe(STATS.blocked_filtering[5] + 2 + 1);
    // Top blocked: sorted, limited to 5 (only 4 exist), share of everything
    // that was not allowed (blocked + Safe Search = 1560).
    const topBlocked = data.topBlocked as { name: string; share: number }[];
    expect(topBlocked.map((entry) => entry.name)).toEqual([
      "ads.example.net",
      "tracker.example.com",
      "metrics.example.org",
      "pixel.example.io",
    ]);
    expect(topBlocked[0].share).toBeCloseTo(600 / 1_560);
  });

  it("applies each widget's lists and limit to one shared upstream read", async () => {
    const data = await resolveWidgetData("ws-1", [
      widget("w1"),
      widget("w2", {
        limit: 1,
        showGraph: false,
        showTopBlocked: false,
        showTopClients: true,
        showTopQueried: true,
      }),
    ]);
    await resolveWidgetData("ws-1", [widget("w3")]);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const w2 = (data.w2 as unknown as { data: Record<string, unknown> }).data;
    expect(w2.series).toBeNull();
    expect(w2.topBlocked).toBeNull();
    // Clients: share of all queries. Queried: share of allowed queries
    // (10000 - 1540 blocked - 20 Safe Search = 8440).
    expect(w2.topClients).toEqual([
      { name: "192.0.2.20", count: 6_000, share: 0.6 },
    ]);
    expect(w2.topQueried).toEqual([
      { name: "mail.example.org", count: 1_200, share: 1_200 / 8_440 },
    ]);
  });

  it("shows a temporary pause with its remaining time", async () => {
    serve(adguard({ "/adguard/control/status": () => json(STATUS_PAUSED) }));
    const { w1 } = await resolveWidgetData("ws-1", [widget("w1")]);
    expect(w1).toMatchObject({
      data: { protection: { enabled: false, pausedForMs: 600_000 } },
    });
  });

  it("reports statistics turned off instead of zero numbers", async () => {
    serve(
      adguard({
        "/adguard/control/stats/config": () => json(STATS_CONFIG_DISABLED),
      }),
    );
    const { w1 } = await resolveWidgetData("ws-1", [
      widget("w1", { showTopClients: true }),
    ]);
    expect(w1).toMatchObject({
      data: {
        statsEnabled: false,
        series: null,
        topBlocked: null,
        topClients: null,
        protection: { enabled: true },
      },
    });
  });

  it("treats a server without /control/stats/config (pre-0.107.27) as enabled", async () => {
    serve(
      adguard({
        "/adguard/control/stats/config": () =>
          new Response("", { status: 404 }),
      }),
    );
    const { w1 } = await resolveWidgetData("ws-1", [widget("w1")]);
    expect(w1).toMatchObject({ data: { statsEnabled: true } });
  });

  describe("time range", () => {
    it("narrows the window with ?recent= in ms", async () => {
      serve(
        adguard({
          "/adguard/control/stats": (url) =>
            json(url.searchParams.get("recent") ? STATS_ONE_HOUR : STATS),
        }),
      );
      const { w1 } = await resolveWidgetData("ws-1", [
        widget("w1", { range: "24h" }),
      ]);
      expect(calls()).toContain("/adguard/control/stats?recent=86400000");
      expect(w1).toMatchObject({ data: { windowFallback: false } });
    });

    it("does not ask for more than AdGuard keeps, and says so", async () => {
      const { w1 } = await resolveWidgetData("ws-1", [
        widget("w1", { range: "7d" }),
      ]);
      // interval is 24 h: a 7-day `recent` would be a 400
      expect(calls()).toContain("/adguard/control/stats");
      expect(calls().some((call) => call.includes("recent="))).toBe(false);
      expect(w1).toMatchObject({
        data: { windowFallback: true, window: { points: 24 } },
      });
    });

    it("retries once without ?recent= when the server rejects it", async () => {
      serve(
        adguard({
          "/adguard/control/stats/config": () =>
            json({ ...STATS_CONFIG, interval: "720h" }),
          "/adguard/control/stats": (url) =>
            url.searchParams.has("recent")
              ? new Response("bad recent", { status: 400 })
              : json(STATS),
        }),
      );
      const { w1 } = await resolveWidgetData("ws-1", [
        widget("w1", { range: "7d" }),
      ]);
      expect(calls()).toEqual([
        "/adguard/control/status",
        "/adguard/control/stats/config",
        "/adguard/control/stats?recent=604800000",
        "/adguard/control/stats",
      ]);
      expect(w1).toMatchObject({ data: { windowFallback: true } });
    });

    it("notices a server that ignored ?recent= (window longer than asked)", async () => {
      serve(
        adguard({
          "/adguard/control/stats/config": () =>
            json({ ...STATS_CONFIG, interval: 30 * 86_400_000 }),
        }),
      );
      const { w1 } = await resolveWidgetData("ws-1", [
        widget("w1", { range: "24h" }),
      ]);
      expect(w1).toMatchObject({ data: { windowFallback: false } });

      clearIntegrationState();
      serve(
        adguard({
          "/adguard/control/stats/config": () =>
            json({ ...STATS_CONFIG, interval: 30 * 86_400_000 }),
          "/adguard/control/stats": () =>
            json({ ...STATS, dns_queries: Array(48).fill(1) }),
        }),
      );
      const again = await resolveWidgetData("ws-1", [
        widget("w1", { range: "24h" }),
      ]);
      expect(again.w1).toMatchObject({ data: { windowFallback: true } });
    });
  });

  describe("errors", () => {
    it("asks only /control/status on a wrong password, once, however often it is polled", async () => {
      // AdGuard's own answer to bad Basic credentials: 401, empty body.
      fetchMock.mockImplementation(
        async () => new Response(null, { status: 401 }),
      );
      for (let poll = 0; poll < 20; poll++) {
        const data = await resolveWidgetData("ws-1", [
          widget("w1"),
          widget("w2", { range: "24h" }),
        ]);
        expect(data.w1).toMatchObject({ code: "AUTH_FAILED" });
        expect(data.w2).toMatchObject({ code: "AUTH_FAILED" });
      }
      expect(calls()).toEqual(["/adguard/control/status"]);
    });

    it("retries at once after the connection is edited (new revision)", async () => {
      fetchMock.mockImplementation(
        async () => new Response(null, { status: 401 }),
      );
      await resolveWidgetData("ws-1", [widget("w1")]);
      serve(adguard());
      getResolvedMock.mockResolvedValue({ ...CONNECTION, revision: 2 });
      const data = await resolveWidgetData("ws-1", [widget("w1")]);
      expect(data.w1).toMatchObject({ kind: "ADGUARD" });
    });

    it.each([
      [
        "an unreachable host",
        () => Promise.reject(new TypeError("fetch failed")),
        "UNREACHABLE",
      ],
      [
        "an SSO login page instead of JSON",
        async () =>
          new Response("<html>login</html>", {
            headers: { "content-type": "text/html" },
          }),
        "SSO_REDIRECT",
      ],
      [
        "a redirect to an SSO host",
        async () =>
          new Response(null, {
            status: 302,
            headers: { location: "https://auth.example.org/outpost/start" },
          }),
        "SSO_REDIRECT",
      ],
      [
        "a 404 (not AdGuard, e.g. a router's web UI)",
        async () => new Response("Not Found", { status: 404 }),
        "BAD_RESPONSE",
      ],
      [
        "JSON that is not AdGuard's status",
        async () => json({ status: "ok", app: "something else" }),
        "BAD_RESPONSE",
      ],
      [
        "a server error",
        async () => new Response("", { status: 500 }),
        "BAD_RESPONSE",
      ],
    ])("maps %s to %s", async (_label, respond, code) => {
      fetchMock.mockImplementation(respond);
      const data = await resolveWidgetData("ws-1", [widget("w1")]);
      expect(data.w1).toMatchObject({ code });
      expect(JSON.stringify(data)).not.toContain("dns.lan");
    });

    it("maps stats that are not an object to BAD_RESPONSE", async () => {
      serve(adguard({ "/adguard/control/stats": () => json([1, 2, 3]) }));
      const data = await resolveWidgetData("ws-1", [widget("w1")]);
      expect(data.w1).toMatchObject({ code: "BAD_RESPONSE" });
    });

    it("reports a deleted connection without any request", async () => {
      getResolvedMock.mockResolvedValue(null);
      const data = await resolveWidgetData("ws-1", [widget("w1")]);
      expect(data.w1).toMatchObject({ code: "CONNECTION_NOT_FOUND" });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it("asks for a connection when none is chosen", async () => {
    const data = await resolveWidgetData("ws-1", [
      widget("w1", { connectionId: null }),
    ]);
    expect(data.w1).toEqual({ kind: "ADGUARD", data: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("works without credentials when AdGuard auth is off", async () => {
    getResolvedMock.mockResolvedValue({ ...CONNECTION, secret: {} });
    await resolveWidgetData("ws-1", [widget("w1")]);
    const [, init] = fetchMock.mock.calls[0] as [
      URL,
      { headers: Record<string, string> },
    ];
    expect(init.headers.Authorization).toBeUndefined();
  });

  it("probes with one authenticated status call and reports the version", async () => {
    await expect(probe(createConnectionClient(CONNECTION))).resolves.toEqual({
      version: "v1.0.1",
      authVerified: true,
    });
    expect(calls()).toEqual(["/adguard/control/status"]);
    fetchMock.mockImplementation(
      async () => new Response(null, { status: 401 }),
    );
    await expect(
      probe(createConnectionClient({ ...CONNECTION, revision: 3 })),
    ).rejects.toMatchObject({ code: "AUTH_FAILED" });
  });
});

describe("AdGuard Home config", () => {
  it("parses an empty config to the defaults", () => {
    expect(adguardConfigSchema.parse({})).toEqual({
      connectionId: null,
      range: "instance",
      showGraph: true,
      showTopBlocked: true,
      showTopClients: false,
      showTopQueried: false,
      limit: 5,
    });
  });

  it.each([
    [{ range: "1y" }],
    [{ limit: 0 }],
    [{ limit: 21 }],
    [{ limit: 2.5 }],
    [{ connectionId: "" }],
  ])("rejects %j", (config) => {
    expect(adguardConfigSchema.safeParse(config).success).toBe(false);
  });
});
