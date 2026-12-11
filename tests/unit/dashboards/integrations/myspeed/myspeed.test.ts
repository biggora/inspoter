import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// MySpeed through the real foundation: resolveWidgetData -> the registered
// schema and resolver -> connection client -> TTL cache -> integrationFetch.
// Only the edges are mocked: the database (getResolved), DNS and global fetch.

vi.mock("node:dns", () => ({ lookup: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/services/app-connections", () => ({ getResolved: vi.fn() }));

import {
  clearIntegrationState,
  createConnectionClient,
  type ResolvedConnection,
} from "@/lib/dashboards/integrations/core/client";
import {
  myspeedAuthHeaders,
  probe,
} from "@/lib/dashboards/integrations/myspeed/client";
import { myspeedMeta } from "@/lib/dashboards/integrations/myspeed/meta";
import { myspeedConfigSchema } from "@/lib/dashboards/integrations/myspeed/schema";
import type { MyspeedPayload } from "@/lib/dashboards/integrations/myspeed/types";
import { getResolved } from "@/lib/services/app-connections";
import { resolveWidgetData } from "@/lib/services/dashboard-widget-data";
import { homeLabRows, NOW } from "./fixtures";

const CONNECTION: ResolvedConnection = {
  id: "conn-ms",
  workspaceId: "ws-1",
  app: "MYSPEED",
  label: "Speed",
  baseUrl: "https://myspeed.lan/sub",
  publicUrl: "https://speed.example.com",
  allowInsecureTls: false,
  revision: 1,
  secret: { proxyUsername: "svc", proxyPassword: "app-pass" },
};

const widget = (id: string, config: unknown = { connectionId: "conn-ms" }) => ({
  id,
  kind: "MYSPEED" as const,
  config: config as never,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

type FetchCall = [URL, { headers: Record<string, string> }];

describe("MySpeed widget: connection -> fetch -> cache -> payload", () => {
  const getResolvedMock = vi.mocked(getResolved);
  let fetchMock: ReturnType<typeof vi.fn>;
  let statusResponse: () => Response;

  const calls = (path: string) =>
    (fetchMock.mock.calls as FetchCall[]).filter(
      ([url]) => new URL(String(url)).pathname === path,
    );

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    clearIntegrationState();
    getResolvedMock.mockReset();
    getResolvedMock.mockResolvedValue(CONNECTION);
    statusResponse = () => json({ paused: false, running: true });
    fetchMock = vi.fn(async (url: URL) =>
      new URL(String(url)).pathname.endsWith("/status")
        ? statusResponse()
        : json(homeLabRows()),
    );
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reads the 30-day list once, under the base path, through the proxy credential", async () => {
    const data = await resolveWidgetData("ws-1", [widget("w1")]);

    const [list] = calls("/sub/api/speedtests");
    expect(list).toBeDefined();
    expect(new URL(String(list[0])).search).toBe("?hours=720&limit=1000");
    // The proxy credential rides as Basic; no app password is set, so none sent.
    expect(list[1].headers.Authorization).toBe(
      `Basic ${Buffer.from("svc:app-pass").toString("base64")}`,
    );
    expect(list[1].headers.password).toBeUndefined();
    expect(list[1].headers["x-password"]).toBeUndefined();
    expect(calls("/sub/api/speedtests/status")).toHaveLength(1);
    expect(JSON.stringify(data)).not.toContain("app-pass");
    expect(JSON.stringify(data)).not.toContain("Validation error");
  });

  it("shapes the latest test, three averages and the default 7-day chart", async () => {
    const data = await resolveWidgetData("ws-1", [widget("w1")]);
    const payload = (data.w1 as { data: MyspeedPayload }).data;

    expect(payload.latest).toEqual({
      at: "2026-12-11T11:00:00.000Z",
      failed: false,
      downloadMbit: 400,
      uploadMbit: 40,
      pingMs: 10,
    });
    expect(payload.averages.map((a) => a.range)).toEqual(["24h", "7d", "30d"]);
    expect(payload.averages[0]).toMatchObject({
      sampleCount: 8,
      failedCount: 0,
      downloadMbit: 450,
      uploadMbit: 45,
      pingMs: 15,
      coverageHours: 22,
      truncated: false,
    });
    // The failing month never enters the means; the counts tell the truth.
    expect(payload.averages[1]).toMatchObject({
      sampleCount: 32,
      failedCount: 24,
      downloadMbit: 450,
      coverageHours: 94,
    });
    expect(payload.averages[2]).toMatchObject({
      sampleCount: 32,
      failedCount: 208,
      downloadMbit: 450,
      coverageHours: 94,
    });
    expect(payload.history?.range).toBe("7d");
    expect(payload.history?.points).toHaveLength(32);
    expect(payload).toMatchObject({
      paused: false,
      running: true,
      appUrl: "https://speed.example.com",
    });
  });

  it("serves two widgets with different ranges from one list request", async () => {
    const data = await resolveWidgetData("ws-1", [
      widget("w1", { connectionId: "conn-ms", range: "24h" }),
      widget("w2", { connectionId: "conn-ms", range: "30d" }),
      widget("w3", { connectionId: "conn-ms", showChart: false }),
    ]);
    await resolveWidgetData("ws-1", [widget("w4")]);

    expect(calls("/sub/api/speedtests")).toHaveLength(1);
    const history = (id: string) =>
      (data[id] as { data: MyspeedPayload }).data.history;
    expect(history("w1")).toMatchObject({ range: "24h" });
    expect(history("w1")?.points).toHaveLength(8);
    expect(history("w2")).toMatchObject({ range: "30d" });
    expect(history("w3")).toBeNull();
  });

  it("sends the optional app password as x-password and password", async () => {
    getResolvedMock.mockResolvedValue({
      ...CONNECTION,
      secret: { ...CONNECTION.secret, password: "s3cret" },
    });
    await resolveWidgetData("ws-1", [widget("w1")]);

    const [list] = calls("/sub/api/speedtests");
    expect(list[1].headers.password).toBe("s3cret");
    expect(list[1].headers["x-password"]).toBe("s3cret");
    expect(list[1].headers.Authorization).toMatch(/^Basic /);
  });

  it("keeps a non-Latin-1 password out of the plain header", () => {
    expect(myspeedAuthHeaders({ password: "пароль ü" })).toEqual({
      "x-password": encodeURIComponent("пароль ü"),
    });
    expect(myspeedAuthHeaders({ password: "Grüße" })).toEqual({
      "x-password": encodeURIComponent("Grüße"),
      password: "Grüße",
    });
    expect(myspeedAuthHeaders({})).toEqual({});
  });

  it("treats an empty list as no tests yet, not as an error", async () => {
    fetchMock.mockImplementation(async (url: URL) =>
      new URL(String(url)).pathname.endsWith("/status")
        ? json({ paused: true, running: false })
        : json([]),
    );
    const data = await resolveWidgetData("ws-1", [widget("w1")]);
    const payload = (data.w1 as { data: MyspeedPayload }).data;

    expect(payload.latest).toBeNull();
    expect(payload.averages.every((a) => a.sampleCount === 0)).toBe(true);
    expect(payload.averages[0].downloadMbit).toBeNull();
    expect(payload.paused).toBe(true);
  });

  it.each([
    ["a missing route (404)", () => json({ message: "Route not found" }, 404)],
    ["a rejected password (401)", () => json({ message: "nope" }, 401)],
    ["a non-object body", () => json("ok")],
  ])(
    "drops only the status flags on %s, and does not latch the connection",
    async (_label, respond) => {
      statusResponse = respond;
      const first = await resolveWidgetData("ws-1", [widget("w1")]);
      const payload = (first.w1 as { data: MyspeedPayload }).data;

      expect(payload.paused).toBeNull();
      expect(payload.running).toBeNull();
      expect(payload.latest).not.toBeNull();
      // A latched connection would fail every later read, cached or not.
      const second = await resolveWidgetData("ws-1", [widget("w2")]);
      expect(second.w2).toMatchObject({ kind: "MYSPEED" });
      expect(second.w2).not.toHaveProperty("code");
    },
  );

  it("asks for a connection when none is chosen, without any request", async () => {
    const data = await resolveWidgetData("ws-1", [
      widget("w1", { connectionId: null }),
    ]);
    expect(data.w1).toEqual({ kind: "MYSPEED", data: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports another app's connection as CONNECTION_NOT_FOUND", async () => {
    getResolvedMock.mockResolvedValue({ ...CONNECTION, app: "QBITTORRENT" });
    const data = await resolveWidgetData("ws-1", [widget("w1")]);
    expect(data.w1).toMatchObject({ code: "CONNECTION_NOT_FOUND" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps a rejected password to AUTH_FAILED once and remembers it", async () => {
    fetchMock.mockImplementation(async () =>
      json(
        { message: "Please provide the correct password in the header" },
        401,
      ),
    );
    const first = await resolveWidgetData("ws-1", [widget("w1")]);
    const second = await resolveWidgetData("ws-1", [widget("w1")]);

    expect(first.w1).toMatchObject({ code: "AUTH_FAILED" });
    expect(second.w1).toMatchObject({ code: "AUTH_FAILED" });
    expect(JSON.stringify(first)).not.toContain("correct password");
    expect(calls("/sub/api/speedtests")).toHaveLength(1);
  });

  it.each([
    [
      "an unreachable host",
      () => Promise.reject(new TypeError("fetch failed")),
      "UNREACHABLE",
    ],
    [
      "a wrong path prefix (404)",
      async () => json({ message: "Route not found" }, 404),
      "BAD_RESPONSE",
    ],
    ["a JSON object instead of a list", async () => json({}), "BAD_RESPONSE"],
    [
      "the SSO proxy's login redirect",
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://auth.example.org/application/o/" },
        }),
      "SSO_REDIRECT",
    ],
    [
      "the SSO proxy's login page",
      async () =>
        new Response("<!doctype html><html></html>", {
          headers: { "content-type": "text/html" },
        }),
      "SSO_REDIRECT",
    ],
  ])("maps %s to %s", async (_label, respond, code) => {
    fetchMock.mockImplementation(respond);
    const data = await resolveWidgetData("ws-1", [widget("w1")]);
    expect(data.w1).toMatchObject({ code });
  });

  it("probes with one authenticated read of the newest test", async () => {
    await expect(probe(createConnectionClient(CONNECTION))).resolves.toEqual({
      version: null,
      authVerified: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as FetchCall;
    expect(String(url)).toBe(
      "https://myspeed.lan/sub/api/speedtests?hours=720&limit=1",
    );
    expect(init.headers.Authorization).toMatch(/^Basic /);
  });

  it("fails the probe on a body that is not MySpeed's", async () => {
    fetchMock.mockImplementation(async () => json({ ok: true }));
    await expect(
      probe(createConnectionClient(CONNECTION)),
    ).rejects.toMatchObject({ code: "BAD_RESPONSE" });
  });
});

describe("MySpeed config and meta", () => {
  it("defaults every option, so a bare stored config keeps parsing", () => {
    expect(myspeedConfigSchema.parse({})).toEqual({
      connectionId: null,
      range: "7d",
      showChart: true,
    });
    expect(
      myspeedConfigSchema.parse({
        connectionId: "c1",
        range: "30d",
        showChart: false,
        extra: 1,
      }),
    ).toEqual({ connectionId: "c1", range: "30d", showChart: false });
    expect(myspeedConfigSchema.safeParse({ range: "1y" }).success).toBe(false);
  });

  it("is offered in the picker and needs no credentials of its own", () => {
    expect(myspeedMeta).toMatchObject({
      app: "MYSPEED",
      implemented: true,
      authOptional: true,
    });
    expect(myspeedMeta.usesAuthorizationHeader).toBeFalsy();
  });
});
