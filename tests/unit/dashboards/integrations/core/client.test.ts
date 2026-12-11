import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ERROR_TTL_MS,
  clearIntegrationState,
  createConnectionClient,
  invalidateConnection,
  type ResolvedConnection,
} from "@/lib/dashboards/integrations/core/client";
import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import { appLink } from "@/lib/dashboards/integrations/core/links";
import {
  apiKeyHeaders,
  basicAuthHeaders,
  cookieHeaders,
  readSetCookie,
} from "@/lib/dashboards/integrations/core/auth";

function connection(
  over: Partial<ResolvedConnection> = {},
): ResolvedConnection {
  return {
    id: "conn-1",
    workspaceId: "ws-1",
    app: "RADARR",
    label: "Radarr",
    baseUrl: "https://radarr.example.com",
    publicUrl: null,
    allowInsecureTls: false,
    revision: 1,
    secret: { apiKey: "k" },
    ...over,
  };
}

describe("connection client cache", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearIntegrationState();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("serves a resource once per TTL for every client of a connection", async () => {
    const load = vi.fn().mockResolvedValue({ n: 1 });

    const a = createConnectionClient(connection());
    const b = createConnectionClient(connection());
    await Promise.all([a.cached("queue", load), b.cached("queue", load)]);
    await a.cached("queue", load);

    expect(load).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(20_001);
    await a.cached("queue", load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("keeps resources and connections apart", async () => {
    const load = vi.fn().mockResolvedValue(1);
    const one = createConnectionClient(connection());
    const other = createConnectionClient(connection({ id: "conn-2" }));

    await one.cached("a", load);
    await one.cached("b", load);
    await other.cached("a", load);

    expect(load).toHaveBeenCalledTimes(3);
  });

  it("starts clean after the connection is edited (new revision)", async () => {
    const load = vi.fn().mockResolvedValue(1);
    await createConnectionClient(connection()).cached("a", load);
    await createConnectionClient(connection({ revision: 2 })).cached("a", load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("forgets a connection's cache and session on invalidate", async () => {
    const load = vi.fn().mockResolvedValue(1);
    const client = createConnectionClient(connection());
    await client.cached("a", load);
    client.session.set("SID", 60_000);

    invalidateConnection("conn-1");

    await client.cached("a", load);
    expect(load).toHaveBeenCalledTimes(2);
    expect(client.session.get()).toBeNull();
  });

  it("caches a typed failure briefly and a rejected login for long", async () => {
    const client = createConnectionClient(connection());
    const unreachable = vi
      .fn()
      .mockRejectedValue(new IntegrationError("UNREACHABLE"));
    const auth = vi.fn().mockRejectedValue(new IntegrationError("AUTH_FAILED"));

    await expect(client.cached("u", unreachable)).rejects.toThrow();
    await expect(client.cached("a", auth)).rejects.toThrow();
    await expect(client.cached("u", unreachable)).rejects.toThrow();
    expect(unreachable).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(10_001);
    await expect(client.cached("u", unreachable)).rejects.toThrow();
    await expect(client.cached("a", auth)).rejects.toThrow();
    expect(unreachable).toHaveBeenCalledTimes(2);
    expect(auth).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(ERROR_TTL_MS.AUTH_FAILED!);
    await expect(client.cached("a", auth)).rejects.toThrow();
    expect(auth).toHaveBeenCalledTimes(2);
  });

  it("does not cache an unexpected (non-integration) failure", async () => {
    const client = createConnectionClient(connection());
    const load = vi.fn().mockRejectedValue(new TypeError("bug"));
    await expect(client.cached("a", load)).rejects.toThrow(TypeError);
    await expect(client.cached("a", load)).rejects.toThrow(TypeError);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("connection session", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearIntegrationState();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("logs in once for concurrent callers and reuses the session until it expires", async () => {
    const client = createConnectionClient(connection());
    const login = vi.fn().mockResolvedValue("SID-1");

    const values = await Promise.all([
      client.session.ensure(login, 1_000),
      client.session.ensure(login, 1_000),
      client.session.ensure(login, 1_000),
    ]);
    await client.session.ensure(login, 1_000);

    expect(values).toEqual(["SID-1", "SID-1", "SID-1"]);
    expect(login).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1_001);
    await client.session.ensure(login, 1_000);
    expect(login).toHaveBeenCalledTimes(2);
  });

  it("does not store a session when the login fails, and lets the next call retry", async () => {
    const client = createConnectionClient(connection());
    const login = vi
      .fn()
      .mockRejectedValueOnce(new IntegrationError("AUTH_FAILED"))
      .mockResolvedValueOnce("SID-2");

    await expect(client.session.ensure(login, 1_000)).rejects.toThrow();
    expect(client.session.get()).toBeNull();
    await expect(client.session.ensure(login, 1_000)).resolves.toBe("SID-2");
  });

  it("isolates sessions per connection and per revision", () => {
    createConnectionClient(connection()).session.set("A", 1_000);
    expect(
      createConnectionClient(connection({ id: "conn-2" })).session.get(),
    ).toBeNull();
    expect(
      createConnectionClient(connection({ revision: 2 })).session.get(),
    ).toBeNull();
  });
});

describe("appLink", () => {
  it("prefers the public address and joins a path", () => {
    expect(
      appLink(
        { baseUrl: "http://radarr:7878", publicUrl: "https://m.example.com/" },
        "/movie/12",
      ),
    ).toBe("https://m.example.com/movie/12");
    expect(appLink({ baseUrl: "http://nas.lan/radarr", publicUrl: null })).toBe(
      "http://nas.lan/radarr",
    );
  });
});

describe("auth helpers", () => {
  it("builds an API key header, with an optional name", () => {
    expect(apiKeyHeaders({ apiKey: "k" })).toEqual({ "X-Api-Key": "k" });
    expect(apiKeyHeaders({ apiKey: "k" }, "Authorization")).toEqual({
      Authorization: "k",
    });
    expect(apiKeyHeaders({})).toEqual({});
  });

  it("builds Basic auth, and nothing for an open instance", () => {
    expect(basicAuthHeaders({ username: "a", password: "b" })).toEqual({
      Authorization: `Basic ${Buffer.from("a:b").toString("base64")}`,
    });
    expect(basicAuthHeaders({})).toEqual({});
  });

  it("builds and reads cookies", () => {
    expect(cookieHeaders("SID", "x")).toEqual({ Cookie: "SID=x" });
    expect(
      readSetCookie(["other=1; Path=/", "SID=abc=; HttpOnly; Path=/"], "SID"),
    ).toBe("abc=");
    expect(readSetCookie(["other=1"], "SID")).toBeNull();
  });
});
