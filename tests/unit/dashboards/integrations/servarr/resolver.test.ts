import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shared Servarr resolver through the real chain, as the reference app
// does it: resolveWidgetData -> resolveIntegrationWidget -> the registered
// RADARR schema + resolver -> connection client -> cache -> integrationFetch.
// Only the database, DNS and the network are mocked; the registry is NOT, so
// radarr/schema.ts and radarr/resolver.ts are what runs.

vi.mock("node:dns", () => ({ lookup: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/services/app-connections", () => ({ getResolved: vi.fn() }));

import { clearIntegrationState } from "@/lib/dashboards/integrations/core/client";
import { LIBRARY_WAIT_MS } from "@/lib/dashboards/integrations/servarr/resolver";
import { getResolved } from "@/lib/services/app-connections";
import { resolveWidgetData } from "@/lib/services/dashboard-widget-data";
import {
  API_KEY,
  calledPaths,
  connection,
  json,
  servarrFetch,
} from "./fixtures";

const widget = (id: string, config: Record<string, unknown> = {}) => ({
  id,
  kind: "RADARR" as const,
  config: { connectionId: "conn-radarr", ...config } as never,
});

describe("Servarr resolver (through Radarr)", () => {
  const getResolvedMock = vi.mocked(getResolved);
  let fetchMock: ReturnType<typeof servarrFetch>;

  beforeEach(() => {
    clearIntegrationState();
    getResolvedMock.mockReset();
    getResolvedMock.mockResolvedValue(connection("RADARR"));
    fetchMock = servarrFetch("radarr");
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reads only the default sections, under the base path, with the key in a header", async () => {
    const data = await resolveWidgetData("ws-1", [widget("w1")]);

    expect(calledPaths("radarr", fetchMock).sort()).toEqual([
      "/health",
      "/queue",
      "/queue/status",
      "/system/status",
      "/wanted/missing",
    ]);
    for (const [url, init] of fetchMock.mock.calls as unknown as [
      URL,
      { headers: Record<string, string> },
    ][]) {
      expect(String(url)).toMatch(
        /^https:\/\/media\.example\.test\/arr\/api\/v3\//,
      );
      expect(String(url)).not.toMatch(/apikey/i);
      expect(init.headers["X-Api-Key"]).toBe(API_KEY);
      expect(init.headers.Accept).toBe("application/json");
    }
    const queueUrl = new URL(
      String(
        fetchMock.mock.calls.find((call) =>
          String(call[0]).includes("/queue?"),
        )?.[0],
      ),
    );
    expect(Object.fromEntries(queueUrl.searchParams)).toEqual({
      page: "1",
      pageSize: "10",
      sortKey: "timeleft",
      sortDirection: "ascending",
      includeMovie: "true",
      includeUnknownMovieItems: "true",
    });
    const missingUrl = new URL(
      String(
        fetchMock.mock.calls.find((call) =>
          String(call[0]).includes("/wanted/missing"),
        )?.[0],
      ),
    );
    expect(missingUrl.searchParams.get("pageSize")).toBe("0");
    expect(missingUrl.searchParams.has("sortKey")).toBe(false);

    expect(data.w1).toMatchObject({
      kind: "RADARR",
      data: {
        app: "radarr",
        appUrl: "https://arr.example.test",
        sections: ["stats", "health", "queue"],
        statKeys: ["missing", "queued"],
        stats: {
          missing: 8,
          queued: 5,
          queueAttention: "warning",
          library: null,
          libraryPending: false,
        },
        health: { warnings: 1, notices: 1 },
        upcoming: null,
        disk: null,
        failed: {},
      },
    });
  });

  it("never puts the key, the server address or download internals in the payload", async () => {
    const data = await resolveWidgetData("ws-1", [
      widget("w1", {
        sections: ["stats", "health", "queue", "upcoming", "disk"],
      }),
    ]);
    const text = JSON.stringify(data);
    expect(text).not.toContain(API_KEY);
    expect(text).not.toContain("media.example.test");
    expect(text).not.toContain("AAAA0000");
    expect(text).not.toContain("secret-folder");
  });

  it("serves two widgets on one connection with one request per document", async () => {
    await resolveWidgetData("ws-1", [widget("w1"), widget("w2", { limit: 1 })]);
    await resolveWidgetData("ws-1", [widget("w3")]);

    const paths = calledPaths("radarr", fetchMock);
    expect(paths).toHaveLength(new Set(paths).size);
  });

  it("applies each widget's own limit to the shared queue", async () => {
    const data = await resolveWidgetData("ws-1", [
      widget("w1", { limit: 2, sections: ["queue"] }),
      widget("w2", { limit: 4, sections: ["queue"] }),
    ]);
    const items = (id: string) =>
      (data[id] as { data: { queue: { items: unknown[] } } }).data.queue.items;
    expect(items("w1")).toHaveLength(2);
    expect(items("w2")).toHaveLength(4);
  });

  it("asks for a connection without any request when none is chosen", async () => {
    const data = await resolveWidgetData("ws-1", [
      widget("w1", { connectionId: null }),
    ]);
    expect(data.w1).toEqual({ kind: "RADARR", data: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falls back to pageSize=1 when an older app refuses pageSize=0", async () => {
    fetchMock = servarrFetch("radarr", (path, url) =>
      path === "/wanted/missing" && url.searchParams.get("pageSize") === "0"
        ? new Response("", { status: 400 })
        : null,
    );
    vi.stubGlobal("fetch", fetchMock);

    const data = await resolveWidgetData("ws-1", [widget("w1")]);
    expect(data.w1).toMatchObject({ data: { stats: { missing: 8 } } });
    expect(
      calledPaths("radarr", fetchMock).filter((p) => p === "/wanted/missing"),
    ).toHaveLength(2);
  });

  it("keeps the rest of the tile when one part answers oddly", async () => {
    fetchMock = servarrFetch("radarr", (path) =>
      path === "/wanted/missing" ? new Response("", { status: 500 }) : null,
    );
    vi.stubGlobal("fetch", fetchMock);

    const data = await resolveWidgetData("ws-1", [widget("w1")]);
    expect(data.w1).toMatchObject({
      data: {
        stats: { missing: null, queued: 5 },
        failed: { missing: "BAD_RESPONSE" },
      },
    });
  });

  it("fails the tile when every part fails", async () => {
    fetchMock = servarrFetch("radarr", (path) =>
      path === "/system/status" ? null : new Response("", { status: 500 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const data = await resolveWidgetData("ws-1", [widget("w1")]);
    expect(data.w1).toMatchObject({ code: "BAD_RESPONSE" });
  });

  it("maps a rejected key to AUTH_FAILED after one request", async () => {
    fetchMock = servarrFetch("radarr", () => new Response("", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);

    const first = await resolveWidgetData("ws-1", [widget("w1")]);
    const second = await resolveWidgetData("ws-1", [widget("w1")]);
    expect(first.w1).toMatchObject({ code: "AUTH_FAILED" });
    expect(second.w1).toMatchObject({ code: "AUTH_FAILED" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps an SSO login page to SSO_REDIRECT", async () => {
    fetchMock = servarrFetch(
      "radarr",
      () =>
        new Response("<!doctype html><title>Sign in</title>", {
          headers: { "content-type": "text/html" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const data = await resolveWidgetData("ws-1", [widget("w1")]);
    expect(data.w1).toMatchObject({ code: "SSO_REDIRECT" });
    expect(JSON.stringify(data)).not.toContain("Sign in");
  });

  it("maps a redirect to an SSO host to SSO_REDIRECT", async () => {
    fetchMock = servarrFetch(
      "radarr",
      () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://auth.example.test/login" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const data = await resolveWidgetData("ws-1", [widget("w1")]);
    expect(data.w1).toMatchObject({ code: "SSO_REDIRECT" });
  });

  it("maps an unreachable host to UNREACHABLE", async () => {
    fetchMock = servarrFetch("radarr", () => {
      throw new TypeError("fetch failed");
    });
    vi.stubGlobal("fetch", fetchMock);
    const data = await resolveWidgetData("ws-1", [widget("w1")]);
    expect(data.w1).toMatchObject({ code: "UNREACHABLE" });
  });

  it("refuses a Sonarr behind a Radarr connection, before reading anything else", async () => {
    fetchMock = servarrFetch("radarr", (path) =>
      path === "/system/status" ? json({ appName: "Sonarr" }) : null,
    );
    vi.stubGlobal("fetch", fetchMock);
    const data = await resolveWidgetData("ws-1", [widget("w1")]);
    expect(data.w1).toMatchObject({ code: "BAD_RESPONSE" });
    expect(calledPaths("radarr", fetchMock)).toEqual(["/system/status"]);
  });

  it("reads the library only for library counters, and once", async () => {
    const config = {
      sections: ["stats"],
      stats: ["library", "monitored", "sizeOnDisk"],
    };
    const data = await resolveWidgetData("ws-1", [
      widget("w1", config),
      widget("w2", config),
    ]);
    expect(
      calledPaths("radarr", fetchMock).filter((p) => p === "/movie"),
    ).toHaveLength(1);
    const libraryUrl = fetchMock.mock.calls.find((call) =>
      String(call[0]).includes("/movie"),
    )?.[0];
    expect(String(libraryUrl)).toContain("excludeLocalCovers=true");
    expect(data.w1).toMatchObject({
      data: {
        stats: {
          library: { total: 3, monitored: 2, sizeOnDiskBytes: 8 * 1024 ** 3 },
          libraryPending: false,
        },
      },
    });

    // The default counters never download the library.
    fetchMock.mockClear();
    clearIntegrationState();
    await resolveWidgetData("ws-1", [widget("w3")]);
    expect(calledPaths("radarr", fetchMock)).not.toContain("/movie");
  });

  it("says 'loading' for a slow library and has it on the next poll", async () => {
    vi.useFakeTimers();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchMock = servarrFetch("radarr", async (path) => {
      if (path !== "/movie") return null;
      await gate;
      return null;
    });
    vi.stubGlobal("fetch", fetchMock);
    const config = { sections: ["stats"], stats: ["library"] };

    const pending = resolveWidgetData("ws-1", [widget("w1", config)]);
    await vi.advanceTimersByTimeAsync(LIBRARY_WAIT_MS + 1);
    expect((await pending).w1).toMatchObject({
      data: { stats: { library: null, libraryPending: true } },
    });

    release();
    await vi.advanceTimersByTimeAsync(0);
    const next = await resolveWidgetData("ws-1", [widget("w1", config)]);
    expect(next.w1).toMatchObject({
      data: { stats: { library: { total: 3 }, libraryPending: false } },
    });
    expect(
      calledPaths("radarr", fetchMock).filter((p) => p === "/movie"),
    ).toHaveLength(1);
  });

  it("asks the calendar for an explicit window and keeps Radarr's release types", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-11T10:00:00Z"));
    const data = await resolveWidgetData("ws-1", [
      widget("w1", {
        sections: ["upcoming"],
        daysAhead: 3,
        releaseTypes: ["physicalRelease"],
      }),
    ]);
    const calendarUrl = new URL(
      String(
        fetchMock.mock.calls.find((call) =>
          String(call[0]).includes("/calendar"),
        )?.[0],
      ),
    );
    expect(Object.fromEntries(calendarUrl.searchParams)).toEqual({
      start: "2026-12-11T00:00:00.000Z",
      end: "2026-12-15T00:00:00.000Z",
      unmonitored: "false",
    });
    expect(data.w1).toMatchObject({
      data: {
        upcoming: {
          windowDays: 3,
          items: [
            { title: "Example Upcoming Movie", dateKind: "physicalRelease" },
          ],
        },
      },
    });
  });
});
