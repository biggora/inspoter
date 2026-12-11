import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// THE WORKED REFERENCE. It drives one per-app module (fake-app.ts) through the
// real foundation — resolveWidgetData -> resolveIntegrationWidget -> connection
// client -> TTL cache -> integrationFetch -> SSRF guard — with only the edges
// mocked: the database (getResolved), the network (global fetch) and DNS.
// A per-app session copies this file to
// tests/unit/dashboards/integrations/<app>/ and swaps in its own fixtures.
//
// It proves, in order: connection -> fetch -> payload -> cache -> error code.

vi.mock("node:dns", () => ({ lookup: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/services/app-connections", () => ({ getResolved: vi.fn() }));
// The registry normally maps every app to its own probe/resolve; the reference
// app stands in for RADARR so the real dispatcher is exercised end to end.
vi.mock("@/lib/dashboards/integrations/registry", async () => {
  const fake = await import("./fake-app");
  return {
    INTEGRATION_MODULES: {
      RADARR: { probe: fake.probe, resolve: fake.resolve },
    },
  };
});

import { clearIntegrationState } from "@/lib/dashboards/integrations/core/client";
import { WIDGET_DEADLINE_MS } from "@/lib/dashboards/integrations/resolve";
import type { ResolvedConnection } from "@/lib/dashboards/integrations/core/client";
import { getResolved } from "@/lib/services/app-connections";
import { resolveWidgetData } from "@/lib/services/dashboard-widget-data";
import * as fakeApp from "./fake-app";

const CONNECTION: ResolvedConnection = {
  id: "conn-1",
  workspaceId: "ws-1",
  app: "RADARR",
  label: "Movies",
  baseUrl: "http://nas.lan:7878/radarr",
  publicUrl: "https://movies.example.com",
  allowInsecureTls: false,
  revision: 1,
  secret: { apiKey: "secret-key" },
};

// What the (made-up) upstream answers: a fixture, as a real app's would be a
// captured JSON document under tests/unit/dashboards/integrations/<app>/.
const QUEUE_FIXTURE = {
  totalRecords: 3,
  records: [
    { id: 1, title: "Alien", size: 1000, sizeleft: 250 },
    { id: 2, title: "Brazil", size: 2000, sizeleft: 2000 },
    { id: 3, title: "Casino", size: 0, sizeleft: 0 },
  ],
};

const widget = (id: string, config: unknown = { connectionId: "conn-1" }) => ({
  id,
  kind: "RADARR" as const,
  config: config as never,
});

describe("reference app: connection -> fetch -> cache -> payload -> error code", () => {
  const getResolvedMock = vi.mocked(getResolved);
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    clearIntegrationState();
    getResolvedMock.mockReset();
    getResolvedMock.mockResolvedValue(CONNECTION);
    fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify(QUEUE_FIXTURE), {
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("loads the connection, calls the app with its key, and shapes the payload", async () => {
    const data = await resolveWidgetData("ws-1", [widget("w1")]);

    // The connection is read through the widget's own workspace.
    expect(getResolvedMock).toHaveBeenCalledWith("ws-1", "conn-1");
    // One GET, under the base path prefix, carrying the API key.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [
      URL,
      { headers: Record<string, string> },
    ];
    expect(String(url)).toBe(
      "http://nas.lan:7878/radarr/api/v3/queue?pageSize=20",
    );
    expect(init.headers["X-Api-Key"]).toBe("secret-key");
    // The payload: what the tile draws, nothing else.
    expect(data.w1).toEqual({
      kind: "RADARR",
      data: {
        total: 3,
        items: [
          { id: 1, title: "Alien", progress: 0.75 },
          { id: 2, title: "Brazil", progress: 0 },
          { id: 3, title: "Casino", progress: 0 },
        ],
      },
    });
    expect(JSON.stringify(data)).not.toContain("secret-key");
  });

  it("serves two widgets on one connection from a single upstream call", async () => {
    const data = await resolveWidgetData("ws-1", [widget("w1"), widget("w2")]);
    await resolveWidgetData("ws-1", [widget("w3")]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(Object.keys(data)).toEqual(["w1", "w2"]);
  });

  it("applies each widget's own config to the shared response", async () => {
    // The dispatcher parses configs with the app's registered schema (the
    // placeholder here); a real app's schema.ts is what supplies `limit`. So
    // this one is checked at the module level, on one client.
    const { createConnectionClient } =
      await import("@/lib/dashboards/integrations/core/client");
    const client = createConnectionClient(CONNECTION);

    const [a, b] = await Promise.all([
      fakeApp.resolve(client, fakeApp.fakeConfigSchema.parse({ limit: 1 })),
      fakeApp.resolve(client, fakeApp.fakeConfigSchema.parse({ limit: 2 })),
    ]);

    expect(fakeApp.fakeConfigSchema.parse({}).limit).toBe(5);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a.items).toHaveLength(1);
    expect(b.items).toHaveLength(2);
  });

  it("asks for a connection when none is chosen, without any request", async () => {
    const data = await resolveWidgetData("ws-1", [
      widget("w1", { connectionId: null }),
    ]);

    expect(data.w1).toEqual({ kind: "RADARR", data: null });
    expect(getResolvedMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a deleted or foreign connection as CONNECTION_NOT_FOUND", async () => {
    getResolvedMock.mockResolvedValue(null);
    const gone = await resolveWidgetData("ws-1", [widget("w1")]);
    expect(gone.w1).toMatchObject({ code: "CONNECTION_NOT_FOUND" });

    // An id that belongs to a different app is the same to the tile.
    getResolvedMock.mockResolvedValue({ ...CONNECTION, app: "SONARR" });
    const wrongApp = await resolveWidgetData("ws-1", [widget("w1")]);
    expect(wrongApp.w1).toMatchObject({ code: "CONNECTION_NOT_FOUND" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps a rejected key to AUTH_FAILED and remembers it, so nothing is hammered", async () => {
    fetchMock.mockImplementation(
      async () => new Response("Unauthorized", { status: 401 }),
    );

    const first = await resolveWidgetData("ws-1", [widget("w1")]);
    const second = await resolveWidgetData("ws-1", [widget("w1")]);

    expect(first.w1).toMatchObject({ code: "AUTH_FAILED" });
    expect(second.w1).toMatchObject({ code: "AUTH_FAILED" });
    // The message is ours, never the upstream's body.
    expect(JSON.stringify(first)).not.toContain("Unauthorized");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "an unreachable host",
      () => Promise.reject(new TypeError("fetch failed")),
      "UNREACHABLE",
    ],
    [
      "a login page instead of JSON",
      async () =>
        new Response("<html/>", { headers: { "content-type": "text/html" } }),
      "SSO_REDIRECT",
    ],
    ["a non-JSON body", async () => new Response("pong"), "BAD_RESPONSE"],
    [
      "a redirect to an SSO host",
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://auth.example.org/login" },
        }),
      "SSO_REDIRECT",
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
  });

  it("refuses an address the SSRF policy forbids, without a request", async () => {
    getResolvedMock.mockResolvedValue({
      ...CONNECTION,
      baseUrl: "http://169.254.169.254",
    });
    const data = await resolveWidgetData("ws-1", [widget("w1")]);
    expect(data.w1).toMatchObject({ code: "HOST_BLOCKED" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cuts a slow app off at the widget deadline instead of stalling the dashboard", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(() => new Promise<Response>(() => {}));

    const pending = resolveWidgetData("ws-1", [widget("w1")]);
    await vi.advanceTimersByTimeAsync(WIDGET_DEADLINE_MS + 1);

    expect((await pending).w1).toMatchObject({ code: "TIMEOUT" });
  });

  it("probes with the same client for 'Test connection'", async () => {
    fetchMock.mockImplementation(
      async () => new Response(JSON.stringify({ version: "5.1.0" })),
    );
    const { createConnectionClient } =
      await import("@/lib/dashboards/integrations/core/client");

    await expect(
      fakeApp.probe(createConnectionClient(CONNECTION)),
    ).resolves.toEqual({ version: "5.1.0", authVerified: true });
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "http://nas.lan:7878/radarr/api/v3/system/status",
    );
  });
});
