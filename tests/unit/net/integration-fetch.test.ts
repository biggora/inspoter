import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:dns", () => ({ lookup: vi.fn() }));

import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import {
  buildIntegrationUrl,
  integrationFetch,
} from "@/lib/net/integration-fetch";

const BASE = "https://radarr.example.com";

function init(fetchMock: ReturnType<typeof vi.fn>, call = 0) {
  return fetchMock.mock.calls[call][1] as RequestInit & {
    headers: Record<string, string>;
    dispatcher?: unknown;
  };
}

async function codeOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(IntegrationError);
  return error as IntegrationError;
}

describe("buildIntegrationUrl", () => {
  it("keeps the base path prefix of an app behind a reverse proxy", () => {
    expect(
      buildIntegrationUrl("http://nas.lan:7878/radarr/", "/api/v3/queue").href,
    ).toBe("http://nas.lan:7878/radarr/api/v3/queue");
    expect(buildIntegrationUrl("http://nas.lan", "status").href).toBe(
      "http://nas.lan/status",
    );
  });

  it("adds query parameters and skips empty ones", () => {
    const url = buildIntegrationUrl(BASE, "x", {
      page: 2,
      all: true,
      none: null,
      gone: undefined,
    });
    expect(url.search).toBe("?page=2&all=true");
  });

  it("refuses a base that is not http(s)", () => {
    expect(() => buildIntegrationUrl("ftp://nas.lan", "x")).toThrow(
      IntegrationError,
    );
    expect(() => buildIntegrationUrl("not a url", "x")).toThrow(
      IntegrationError,
    );
  });
});

describe("integrationFetch", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const base = { baseUrl: BASE, blockPrivate: false };

  it("returns status, text, parsed JSON and Set-Cookie values", async () => {
    const headers = new Headers({ "content-type": "application/json" });
    headers.append("set-cookie", "SID=abc; HttpOnly; path=/");
    fetchMock.mockResolvedValue(
      new Response('{"ok":true}', { status: 200, headers }),
    );

    const response = await integrationFetch({ ...base, path: "/api" });

    expect(response.status).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    expect(response.setCookies).toEqual(["SID=abc; HttpOnly; path=/"]);
    expect(response.finalUrl.href).toBe(`${BASE}/api`);
  });

  it("exposes the raw bytes for binary answers", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
    fetchMock.mockResolvedValue(new Response(png));

    const response = await integrationFetch({ ...base, path: "/poster.png" });

    expect(response.bytes.equals(png)).toBe(true);
  });

  it("sends caller headers, a JSON body and manual redirects", async () => {
    fetchMock.mockResolvedValue(new Response("{}"));

    await integrationFetch({
      ...base,
      path: "/api",
      method: "POST",
      headers: { "X-Api-Key": "k" },
      json: { a: 1 },
    });

    const sent = init(fetchMock);
    expect(sent.method).toBe("POST");
    expect(sent.redirect).toBe("manual");
    expect(sent.headers["X-Api-Key"]).toBe("k");
    expect(sent.headers["Content-Type"]).toBe("application/json");
    expect(sent.headers.Accept).toBe("application/json");
    expect(sent.headers["User-Agent"]).toBe("Inspoter-Integrations/1");
    expect(sent.body).toBe('{"a":1}');
  });

  it("sends a form body as application/x-www-form-urlencoded", async () => {
    fetchMock.mockResolvedValue(new Response("Ok."));

    await integrationFetch({
      ...base,
      path: "/api/v2/auth/login",
      method: "POST",
      form: { username: "admin", password: "p&ss word" },
    });

    const sent = init(fetchMock);
    expect(sent.headers["Content-Type"]).toBe(
      "application/x-www-form-urlencoded",
    );
    expect(sent.body).toBe("username=admin&password=p%26ss+word");
  });

  it("uses a different agent for a self-signed certificate, and reuses it", async () => {
    fetchMock.mockImplementation(async () => new Response("{}"));

    await integrationFetch({ ...base, path: "/a" });
    await integrationFetch({ ...base, path: "/a", allowInsecureTls: true });
    await integrationFetch({ ...base, path: "/b", allowInsecureTls: true });

    const strict = init(fetchMock, 0).dispatcher;
    const lax = init(fetchMock, 1).dispatcher;
    expect(strict).toBeDefined();
    expect(lax).not.toBe(strict);
    expect(init(fetchMock, 2).dispatcher).toBe(lax);
  });

  describe("address policy", () => {
    it("refuses the metadata address before any request", async () => {
      const error = await codeOf(
        integrationFetch({
          ...base,
          baseUrl: "http://169.254.169.254",
          path: "/latest/meta-data",
        }),
      );
      expect(error.code).toBe("HOST_BLOCKED");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("refuses link-local IPv6 and non-http bases", async () => {
      expect(
        (
          await codeOf(
            integrationFetch({
              ...base,
              baseUrl: "http://[fe80::1]",
              path: "/",
            }),
          )
        ).code,
      ).toBe("HOST_BLOCKED");
      expect(
        (
          await codeOf(
            integrationFetch({ ...base, baseUrl: "file:///etc", path: "/" }),
          )
        ).code,
      ).toBe("HOST_BLOCKED");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("allows a LAN address by default and refuses it when private is blocked", async () => {
      fetchMock.mockImplementation(async () => new Response("{}"));

      await expect(
        integrationFetch({
          baseUrl: "http://192.168.1.20:7878",
          path: "/",
          blockPrivate: false,
        }),
      ).resolves.toMatchObject({ status: 200 });
      const error = await codeOf(
        integrationFetch({
          baseUrl: "http://192.168.1.20:7878",
          path: "/",
          blockPrivate: true,
        }),
      );
      expect(error.code).toBe("HOST_BLOCKED");
    });
  });

  describe("redirects", () => {
    it("follows a same-origin redirect and keeps the caller headers", async () => {
      fetchMock
        .mockResolvedValueOnce(
          new Response(null, { status: 302, headers: { location: "/v2/x" } }),
        )
        .mockResolvedValueOnce(new Response("{}"));

      const response = await integrationFetch({
        ...base,
        path: "/x",
        headers: { "X-Api-Key": "k" },
      });

      expect(response.finalUrl.href).toBe(`${BASE}/v2/x`);
      expect(init(fetchMock, 1).headers["X-Api-Key"]).toBe("k");
    });

    it("reports a redirect to another host as SSO_REDIRECT, without following it", async () => {
      fetchMock.mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "https://auth.example.org/login?next=/x" },
        }),
      );

      const error = await codeOf(
        integrationFetch({
          ...base,
          path: "/x",
          headers: { "X-Api-Key": "k", Cookie: "SID=1" },
        }),
      );

      expect(error.code).toBe("SSO_REDIRECT");
      expect(error.status).toBe(302);
      // Nothing is sent to the login host — not even the base headers.
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("reports a redirect to the same host on another scheme as BAD_RESPONSE", async () => {
      fetchMock.mockResolvedValueOnce(
        new Response(null, {
          status: 301,
          headers: { location: "https://radarr.example.com:8443/x" },
        }),
      );

      const error = await codeOf(
        integrationFetch({
          ...base,
          baseUrl: "http://radarr.example.com",
          path: "/x",
        }),
      );

      expect(error.code).toBe("BAD_RESPONSE");
      expect(error.message).toContain("scheme or port");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("turns a POST into a body-less GET after a 302", async () => {
      fetchMock
        .mockResolvedValueOnce(
          new Response(null, { status: 302, headers: { location: "/y" } }),
        )
        .mockResolvedValueOnce(new Response("{}"));

      await integrationFetch({ ...base, path: "/x", method: "POST", json: {} });

      expect(init(fetchMock, 1).method).toBe("GET");
      expect(init(fetchMock, 1).body).toBeUndefined();
    });

    it("gives up after three redirects with BAD_RESPONSE", async () => {
      fetchMock.mockImplementation(
        async () =>
          new Response(null, { status: 302, headers: { location: "/next" } }),
      );

      const error = await codeOf(integrationFetch({ ...base, path: "/x" }));

      expect(error.code).toBe("BAD_RESPONSE");
      expect(fetchMock).toHaveBeenCalledTimes(4);
    });
  });

  describe("error mapping", () => {
    it.each([401, 403])("maps %s to AUTH_FAILED", async (status) => {
      fetchMock.mockResolvedValue(new Response("nope", { status }));
      const error = await codeOf(integrationFetch({ ...base, path: "/x" }));
      expect(error.code).toBe("AUTH_FAILED");
      expect(error.status).toBe(status);
    });

    it("maps other statuses to BAD_RESPONSE without echoing the body", async () => {
      fetchMock.mockResolvedValue(
        new Response("secret internal page", { status: 500 }),
      );
      const error = await codeOf(integrationFetch({ ...base, path: "/x" }));
      expect(error.code).toBe("BAD_RESPONSE");
      expect(error.message).not.toContain("secret");
    });

    it("lets the caller accept a status (qBittorrent answers 403 on a dead session)", async () => {
      fetchMock.mockResolvedValue(new Response("Forbidden", { status: 403 }));
      const response = await integrationFetch({
        ...base,
        path: "/x",
        acceptStatus: (s) => s === 403,
      });
      expect(response.status).toBe(403);
    });

    it("maps a web page where JSON was expected to SSO_REDIRECT (a proxy login page)", async () => {
      fetchMock.mockResolvedValue(
        new Response("<!doctype html><title>Sign in</title>", {
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
      );
      const response = await integrationFetch({ ...base, path: "/x" });
      expect(() => response.json()).toThrow(
        expect.objectContaining({ code: "SSO_REDIRECT" }),
      );
    });

    it("maps other non-JSON bodies to BAD_RESPONSE on json()", async () => {
      fetchMock.mockResolvedValue(new Response("pong"));
      const response = await integrationFetch({ ...base, path: "/x" });
      expect(() => response.json()).toThrow(
        expect.objectContaining({ code: "BAD_RESPONSE" }),
      );
    });

    it("maps a refused connection to UNREACHABLE", async () => {
      fetchMock.mockRejectedValue(
        new TypeError("fetch failed", {
          cause: Object.assign(new Error("refused"), { code: "ECONNREFUSED" }),
        }),
      );
      expect(
        (await codeOf(integrationFetch({ ...base, path: "/x" }))).code,
      ).toBe("UNREACHABLE");
    });

    it("maps a certificate failure to TLS_ERROR", async () => {
      fetchMock.mockRejectedValue(
        new TypeError("fetch failed", {
          cause: Object.assign(new Error("self signed"), {
            code: "DEPTH_ZERO_SELF_SIGNED_CERT",
          }),
        }),
      );
      expect(
        (await codeOf(integrationFetch({ ...base, path: "/x" }))).code,
      ).toBe("TLS_ERROR");
    });

    it("maps an aborted request to TIMEOUT", async () => {
      fetchMock.mockRejectedValue(
        Object.assign(new Error("aborted"), { name: "TimeoutError" }),
      );
      expect(
        (await codeOf(integrationFetch({ ...base, path: "/x" }))).code,
      ).toBe("TIMEOUT");
    });
  });

  describe("body cap", () => {
    it("rejects a body over the default 2 MB", async () => {
      fetchMock.mockResolvedValue(
        new Response("x".repeat(2 * 1024 * 1024 + 1)),
      );
      expect(
        (await codeOf(integrationFetch({ ...base, path: "/x" }))).code,
      ).toBe("BAD_RESPONSE");
    });

    it("honours a larger per-call limit, up to a ceiling", async () => {
      fetchMock.mockImplementation(
        async () => new Response("x".repeat(3 * 1024 * 1024)),
      );
      await expect(
        integrationFetch({ ...base, path: "/x", maxBytes: 8 * 1024 * 1024 }),
      ).resolves.toMatchObject({ status: 200 });

      fetchMock.mockImplementation(
        async () => new Response("x".repeat(17 * 1024 * 1024)),
      );
      expect(
        (
          await codeOf(
            integrationFetch({
              ...base,
              path: "/x",
              maxBytes: 100 * 1024 * 1024,
            }),
          )
        ).code,
      ).toBe("BAD_RESPONSE");
    });
  });
});
