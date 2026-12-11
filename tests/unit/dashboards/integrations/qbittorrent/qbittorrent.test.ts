import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// qBittorrent through the real foundation: resolveWidgetData -> the registered
// schema and resolver -> connection client -> cache / session / auth latch ->
// integrationFetch. Only the database, DNS and the network are mocked.
//
// The auth tests matter most: qBittorrent bans the caller's IP for an hour
// after 5 failed logins and never forgets a failure, so a wrong password must
// produce exactly one login attempt, however long a dashboard stays open.

vi.mock("node:dns", () => ({ lookup: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/services/app-connections", () => ({ getResolved: vi.fn() }));

import {
  clearIntegrationState,
  createConnectionClient,
  type ResolvedConnection,
} from "@/lib/dashboards/integrations/core/client";
import type { ConnectionSecret } from "@/lib/dashboards/integrations/core/meta";
import {
  clearRejectedLogins,
  probe,
} from "@/lib/dashboards/integrations/qbittorrent/client";
import { getResolved } from "@/lib/services/app-connections";
import { resolveWidgetData } from "@/lib/services/dashboard-widget-data";
import { MAINDATA_5X } from "./fixtures";

const BASE = "http://nas.lan:8080/qbt";
const MAINDATA_URL = `${BASE}/api/v2/sync/maindata?rid=0`;
const LOGIN_URL = `${BASE}/api/v2/auth/login`;
const PROXY_BASIC = `Basic ${Buffer.from("widgets:app-pass").toString("base64")}`;

function connection(
  secret: ConnectionSecret,
  revision = 1,
): ResolvedConnection {
  return {
    id: "qb-1",
    workspaceId: "ws-1",
    app: "QBITTORRENT",
    label: "Torrents",
    baseUrl: BASE,
    publicUrl: "https://qbt.example.com",
    allowInsecureTls: false,
    revision,
    secret,
  };
}

const NONE_BEHIND_PROXY = connection({
  proxyUsername: "widgets",
  proxyPassword: "app-pass",
});
const PASSWORD = connection({ username: "admin", password: "hunter2" });

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { "content-type": "application/json", ...init.headers },
  });
const text = (body: string, init: ResponseInit = {}) =>
  new Response(body, {
    ...init,
    headers: { "content-type": "text/plain; charset=UTF-8", ...init.headers },
  });
const withSid = (sid: string, name = "SID") => ({
  "set-cookie": `${name}=${sid}; HttpOnly; SameSite=Strict; path=/`,
});

const widget = (id: string, config: Record<string, unknown> = {}) => ({
  id,
  kind: "QBITTORRENT" as const,
  config: { connectionId: "qb-1", ...config } as never,
});

describe("qBittorrent widget", () => {
  const getResolvedMock = vi.mocked(getResolved);
  let calls: Call[];
  let handler: (call: Call) => Response | Promise<Response>;

  const poll = async (...configs: Record<string, unknown>[]) =>
    resolveWidgetData(
      "ws-1",
      (configs.length ? configs : [{}]).map((c, i) => widget(`w${i + 1}`, c)),
    );
  /** Moves the clock past the 15 s snapshot TTL. */
  const later = (ms = 16_000) => vi.setSystemTime(Date.now() + ms);
  const logins = () => calls.filter((call) => call.url === LOGIN_URL);

  beforeEach(() => {
    clearIntegrationState();
    clearRejectedLogins();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-11T12:00:00Z"));
    calls = [];
    handler = () => json(MAINDATA_5X);
    getResolvedMock.mockReset();
    getResolvedMock.mockResolvedValue(NONE_BEHIND_PROXY);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL, init: RequestInit) => {
        const call: Call = {
          url: String(url),
          method: init.method ?? "GET",
          headers: (init.headers ?? {}) as Record<string, string>,
          body: typeof init.body === "string" ? init.body : undefined,
        };
        calls.push(call);
        return handler(call);
      }),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe("no own credentials (trusted proxy or whitelisted subnet)", () => {
    it("reads one maindata snapshot with the proxy credential and shapes the payload", async () => {
      const data = await poll({ filter: "all", limit: 2 });

      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe(MAINDATA_URL);
      expect(calls[0].method).toBe("GET");
      expect(calls[0].headers.Authorization).toBe(PROXY_BASIC);
      expect(calls[0].headers.Cookie).toBeUndefined();
      expect(data.w1).toMatchObject({
        kind: "QBITTORRENT",
        data: {
          downSpeed: 13_002_342,
          globalRatio: 1.37,
          counts: { total: 12 },
          matchingCount: 12,
          appUrl: "https://qbt.example.com",
        },
      });
      const payload = (data.w1 as { data: { torrents: unknown[] } }).data;
      expect(payload.torrents).toHaveLength(2);
      expect(JSON.stringify(data)).not.toContain("app-pass");
      expect(logins()).toHaveLength(0);
    });

    it("keeps the session the app hands out instead of opening one per poll", async () => {
      handler = () => json(MAINDATA_5X, { headers: withSid("bypass-1") });
      await poll();
      later();
      await poll();

      expect(calls).toHaveLength(2);
      expect(calls[1].headers.Cookie).toBe("SID=bypass-1");
      expect(logins()).toHaveLength(0);
    });

    it("drops a dead bypass session and retries once without it", async () => {
      handler = () => json(MAINDATA_5X, { headers: withSid("old") });
      await poll();
      later();
      handler = (call) =>
        call.headers.Cookie
          ? text("Forbidden", { status: 403 })
          : json(MAINDATA_5X, { headers: withSid("new") });
      const data = await poll();

      expect(data.w1).toMatchObject({ kind: "QBITTORRENT" });
      expect(calls.map((c) => c.headers.Cookie)).toEqual([
        undefined,
        "SID=old",
        undefined,
      ]);
      expect(logins()).toHaveLength(0);
    });

    it("reports AUTH_FAILED when the app wants a login, without trying one", async () => {
      handler = () => text("Forbidden", { status: 403 });
      const first = await poll();
      later();
      const second = await poll();

      expect(first.w1).toMatchObject({ code: "AUTH_FAILED" });
      expect(second.w1).toMatchObject({ code: "AUTH_FAILED" });
      expect(calls).toHaveLength(1);
      expect(logins()).toHaveLength(0);
    });

    it("serves widgets with different options from one upstream call", async () => {
      const data = await poll(
        { filter: "all", sort: "name", descending: false, limit: 1 },
        { filter: "seeding" },
        { showTorrents: false },
      );

      expect(calls).toHaveLength(1);
      const torrents = (id: string) =>
        (data[id] as { data: { torrents: { name: string }[] | null } }).data
          .torrents;
      expect(torrents("w1")?.map((t) => t.name)).toEqual([
        "Alpha Linux 24.04 ISO",
      ]);
      expect(torrents("w2")?.map((t) => t.name)).toEqual([
        "Echo Backup",
        "Foxtrot Docs",
      ]);
      expect(torrents("w3")).toBeNull();
    });

    it("asks for a connection when none is chosen, without any request", async () => {
      const data = await resolveWidgetData("ws-1", [
        widget("w1", { connectionId: null }),
      ]);
      expect(data.w1).toEqual({ kind: "QBITTORRENT", data: null });
      expect(calls).toHaveLength(0);
    });
  });

  describe("username and password", () => {
    beforeEach(() => {
      getResolvedMock.mockResolvedValue(PASSWORD);
    });

    it("logs in once with a form post, then reuses the session cookie", async () => {
      handler = (call) =>
        call.url === LOGIN_URL
          ? text("Ok.", { headers: withSid("s-1") })
          : json(MAINDATA_5X);
      await poll();
      later();
      await poll();

      expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
        `POST ${LOGIN_URL}`,
        `GET ${MAINDATA_URL}`,
        `GET ${MAINDATA_URL}`,
      ]);
      const [login, first, second] = calls;
      expect(login.body).toBe("username=admin&password=hunter2");
      expect(login.headers["Content-Type"]).toBe(
        "application/x-www-form-urlencoded",
      );
      // qBittorrent's CSRF check trips over a proxied Referer/Origin.
      const sent = Object.keys(login.headers).map((k) => k.toLowerCase());
      expect(sent).not.toContain("referer");
      expect(sent).not.toContain("origin");
      expect(first.headers.Cookie).toBe("SID=s-1");
      expect(second.headers.Cookie).toBe("SID=s-1");
    });

    it("accepts the 5.2+ answer: 204 and a QBT_SID_<port> cookie", async () => {
      handler = (call) =>
        call.url === LOGIN_URL
          ? new Response(null, {
              status: 204,
              headers: withSid("s-52", "QBT_SID_8080"),
            })
          : json(MAINDATA_5X);
      const data = await poll();

      expect(data.w1).toMatchObject({ kind: "QBITTORRENT" });
      expect(calls[1].headers.Cookie).toBe("QBT_SID_8080=s-52");
    });

    it("shares one login between concurrent callers", async () => {
      handler = async (call) =>
        call.url === LOGIN_URL
          ? text("Ok.", { headers: withSid("s-1") })
          : text("v5.1.4");
      const client = createConnectionClient(PASSWORD);

      const results = await Promise.all(
        Array.from({ length: 5 }, () => probe(client)),
      );

      expect(results[0]).toEqual({ version: "v5.1.4", authVerified: true });
      expect(logins()).toHaveLength(1);
      expect(calls).toHaveLength(6);
    });

    it("re-logs in once when the app forgot the session (403), then retries", async () => {
      handler = (call) =>
        call.url === LOGIN_URL
          ? text("Ok.", { headers: withSid("s-1") })
          : json(MAINDATA_5X);
      await poll();
      later();
      handler = (call) => {
        if (call.url === LOGIN_URL) {
          return text("Ok.", { headers: withSid("s-2") });
        }
        return call.headers.Cookie === "SID=s-2"
          ? json(MAINDATA_5X)
          : text("Forbidden", { status: 403 });
      };
      const data = await poll();

      expect(data.w1).toMatchObject({ kind: "QBITTORRENT" });
      expect(
        calls.slice(2).map((c) => `${c.method} ${c.headers.Cookie ?? "-"}`),
      ).toEqual(["GET SID=s-1", "POST -", "GET SID=s-2"]);
    });

    it("does not log in twice in one poll when a fresh session is refused", async () => {
      handler = (call) =>
        call.url === LOGIN_URL
          ? text("Ok.", { headers: withSid("s-1") })
          : text("Forbidden", { status: 403 });
      const data = await poll();

      expect(data.w1).toMatchObject({ code: "AUTH_FAILED" });
      expect(logins()).toHaveLength(1);
      expect(calls).toHaveLength(2);
    });

    it.each([
      ["a 'Fails.' body (<= 5.1)", () => text("Fails.")],
      ["a 401 (>= 5.2)", () => text("", { status: 401 })],
      ["a 403 (IP banned)", () => text("Forbidden", { status: 403 })],
    ])(
      "never repeats a login refused with %s, however long the dashboard polls",
      async (_label, refuse) => {
        handler = (call) =>
          call.url === LOGIN_URL ? refuse() : json(MAINDATA_5X);

        const first = await poll();
        // Past the 10-minute auth latch and the cached failure, many times.
        for (let i = 0; i < 12; i++) {
          later(11 * 60_000);
          const again = await poll();
          expect(again.w1).toMatchObject({ code: "AUTH_FAILED" });
        }
        await expect(probe(createConnectionClient(PASSWORD))).rejects.toThrow(
          expect.objectContaining({ code: "AUTH_FAILED" }),
        );

        expect(first.w1).toMatchObject({ code: "AUTH_FAILED" });
        expect(calls).toHaveLength(1);
        expect(logins()).toHaveLength(1);
      },
    );

    it("tries one new login once the connection is edited (new revision)", async () => {
      handler = (call) =>
        call.url === LOGIN_URL ? text("Fails.") : json(MAINDATA_5X);
      await poll();

      getResolvedMock.mockResolvedValue(
        connection({ username: "admin", password: "fixed" }, 2),
      );
      handler = (call) =>
        call.url === LOGIN_URL
          ? text("Ok.", { headers: withSid("s-1") })
          : json(MAINDATA_5X);
      const data = await poll();

      expect(data.w1).toMatchObject({ kind: "QBITTORRENT" });
      expect(logins()).toHaveLength(2);
    });

    it("maps a login page from a proxy to SSO_REDIRECT", async () => {
      handler = () =>
        new Response("<html><body>Sign in</body></html>", {
          headers: { "content-type": "text/html" },
        });
      const data = await poll();
      expect(data.w1).toMatchObject({ code: "SSO_REDIRECT" });
    });

    it("keeps the proxy credential next to the session cookie", async () => {
      getResolvedMock.mockResolvedValue(
        connection({
          username: "admin",
          password: "hunter2",
          proxyUsername: "widgets",
          proxyPassword: "app-pass",
        }),
      );
      handler = (call) =>
        call.url === LOGIN_URL
          ? text("Ok.", { headers: withSid("s-1") })
          : json(MAINDATA_5X);
      await poll();

      expect(calls.map((c) => c.headers.Authorization)).toEqual([
        PROXY_BASIC,
        PROXY_BASIC,
      ]);
      expect(calls[1].headers.Cookie).toBe("SID=s-1");
    });
  });

  describe("API key (qBittorrent >= 5.2)", () => {
    it("sends the key as a bearer token and never logs in", async () => {
      getResolvedMock.mockResolvedValue(connection({ apiKey: "qbt_key" }));
      await poll();

      expect(calls).toHaveLength(1);
      expect(calls[0].headers.Authorization).toBe("Bearer qbt_key");
      expect(calls[0].headers.Cookie).toBeUndefined();
    });

    it("never puts the key in place of a proxy's Authorization header", async () => {
      getResolvedMock.mockResolvedValue(
        connection({
          apiKey: "qbt_key",
          proxyUsername: "widgets",
          proxyPassword: "app-pass",
        }),
      );
      await poll();

      expect(calls[0].headers.Authorization).toBe(PROXY_BASIC);
      expect(calls[0].headers["X-API-Key"]).toBe("qbt_key");
    });

    it("maps a refused key to AUTH_FAILED", async () => {
      getResolvedMock.mockResolvedValue(connection({ apiKey: "wrong" }));
      handler = () => text("Forbidden", { status: 403 });
      const data = await poll();

      expect(data.w1).toMatchObject({ code: "AUTH_FAILED" });
      expect(logins()).toHaveLength(0);
    });
  });

  describe("failures", () => {
    it.each([
      [
        "an unreachable host",
        () => Promise.reject(new TypeError("fetch failed")),
        "UNREACHABLE",
      ],
      [
        "an SSO redirect (Authentik)",
        async () =>
          new Response(null, {
            status: 302,
            headers: { location: "https://auth.example.org/flow" },
          }),
        "SSO_REDIRECT",
      ],
      [
        "a web page instead of JSON",
        async () =>
          new Response("<!doctype html>", {
            headers: { "content-type": "text/html" },
          }),
        "SSO_REDIRECT",
      ],
      [
        "a 404 (no WebUI at this path)",
        async () => text("", { status: 404 }),
        "BAD_RESPONSE",
      ],
      [
        "JSON that is not maindata",
        async () => json({ ok: true }),
        "BAD_RESPONSE",
      ],
      ["a server error", async () => text("", { status: 500 }), "BAD_RESPONSE"],
    ])("maps %s to %s", async (_label, respond, code) => {
      handler = respond as () => Promise<Response>;
      const data = await poll();
      expect(data.w1).toMatchObject({ code });
    });
  });

  describe("probe", () => {
    it("reads the version through the proxy", async () => {
      handler = () => text("v5.1.4");
      await expect(
        probe(createConnectionClient(NONE_BEHIND_PROXY)),
      ).resolves.toEqual({ version: "v5.1.4", authVerified: true });
      expect(calls[0].url).toBe(`${BASE}/api/v2/app/version`);
      expect(calls[0].headers.Authorization).toBe(PROXY_BASIC);
    });

    it.each([
      ["a login page", "<html>Sign in</html>", "SSO_REDIRECT"],
      ["something else", "Hello", "BAD_RESPONSE"],
    ])("rejects %s", async (_label, body, code) => {
      handler = () => text(body);
      await expect(
        probe(createConnectionClient(NONE_BEHIND_PROXY)),
      ).rejects.toThrow(expect.objectContaining({ code }));
    });
  });
});
