import type {
  ClientRequest,
  ConnectionClient,
} from "@/lib/dashboards/integrations/core/client";
import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import type { ConnectionSecret } from "@/lib/dashboards/integrations/core/meta";
import type { ProbeResult } from "@/lib/dashboards/integrations/core/probe";
import {
  parseMaindata,
  type QbittorrentSnapshot,
} from "@/lib/dashboards/integrations/qbittorrent/map";
import type { IntegrationResponse } from "@/lib/net/integration-fetch";

// The qBittorrent WebUI API client: every call the widget and the "Test
// connection" button make. Server-only.
//
// Three ways in, chosen from what the connection stores:
//   apiKey   — qBittorrent >= 5.2: `Authorization: Bearer <key>`, no session.
//              When a proxy credential already owns `Authorization`, the key
//              goes as `X-API-Key` instead (accepted by builds after 5.3; on
//              5.2-5.3 the app then answers 403 -> AUTH_FAILED) — the key is
//              never sent in place of the proxy's header.
//   password — `POST /api/v2/auth/login` once, then the session cookie
//              (`SID`, or `QBT_SID_<port>` from 5.2) on every call.
//   none     — the app bypasses its own login for this client (subnet
//              whitelist, or a trusted proxy such as Authentik in front, whose
//              credential the connection client adds by itself). qBittorrent
//              still opens a session per cookie-less request, so the cookie it
//              hands out is kept and sent back, as in password mode.
//
// Logins are dangerous: qBittorrent bans the caller's IP for an hour after 5
// failed logins, and its failure counter never decays — spreading attempts out
// does not help. So a rejected login is never repeated automatically on that
// connection revision (`rejectedLogins`), on top of the foundation's 10-minute
// auth latch. Editing or re-testing the connection gives it a new revision and
// therefore one new attempt. A 403 on an API call means the session died: the
// session is dropped and the call retried once, with at most one login per
// load.

export type QbittorrentAuthMode = "apiKey" | "password" | "none";

/** Kept long: a 403 tells us when the server dropped it (idle timeout 1 h). */
const SESSION_TTL_MS = 12 * 60 * 60_000;
// Worst case per load is maindata (403) + login + maindata: 4 + 3 + 4 s stays
// under the 12 s widget deadline.
const API_TIMEOUT_MS = 4_000;
const LOGIN_TIMEOUT_MS = 3_000;
/** A full snapshot grows with the library (~3.5 KB per torrent measured). */
const MAINDATA_MAX_BYTES = 16 * 1024 * 1024;
const SESSION_COOKIE = /^(SID|QBT_SID_\d+)$/;

/** `connectionId:revision` of every connection whose login was refused. */
const rejectedLogins = new Set<string>();

/** Exposed for tests — like the foundation's stores it is process-global. */
export function clearRejectedLogins(): void {
  rejectedLogins.clear();
}

function hasProxyCredential(secret: ConnectionSecret): boolean {
  return Boolean(
    secret.proxyToken || secret.proxyUsername || secret.proxyPassword,
  );
}

export function authModeOf(secret: ConnectionSecret): QbittorrentAuthMode {
  if (secret.apiKey) return "apiKey";
  if (secret.username || secret.password) return "password";
  return "none";
}

function apiKeyHeader(secret: ConnectionSecret): Record<string, string> {
  const key = secret.apiKey ?? "";
  return hasProxyCredential(secret)
    ? { "X-API-Key": key }
    : { Authorization: `Bearer ${key}` };
}

function guardKey(client: ConnectionClient): string {
  return `${client.connection.id}:${client.connection.revision}`;
}

/** `name=value` of the session cookie among a response's Set-Cookie headers. */
export function sessionCookieOf(setCookies: readonly string[]): string | null {
  for (const header of setCookies) {
    const [pair] = header.split(";");
    const index = pair.indexOf("=");
    if (index <= 0) continue;
    const name = pair.slice(0, index).trim();
    if (SESSION_COOKIE.test(name)) {
      return `${name}=${pair.slice(index + 1).trim()}`;
    }
  }
  return null;
}

function isWebPage(response: IntegrationResponse): boolean {
  return (
    /html/i.test(response.headers.get("content-type") ?? "") ||
    /^\s*</.test(response.text)
  );
}

/**
 * One login attempt. ≤ 5.1 answers 200 with `Ok.` or `Fails.`; ≥ 5.2 answers
 * 204 or 401; 403 is an IP ban (401/403 become AUTH_FAILED in the fetch layer).
 * Resolves to the session cookie, or "" when the app set none.
 */
async function login(client: ConnectionClient): Promise<string> {
  const key = guardKey(client);
  const { username = "", password = "" } = client.connection.secret;
  try {
    // No Origin/Referer: qBittorrent's CSRF check compares a present Referer
    // with the Host header, which a reverse proxy may rewrite.
    const response = await client.request({
      method: "POST",
      path: "/api/v2/auth/login",
      form: { username, password },
      timeoutMs: LOGIN_TIMEOUT_MS,
    });
    if (isWebPage(response)) {
      throw new IntegrationError(
        "SSO_REDIRECT",
        "The login answered with a web page (a login page?)",
        response.status,
      );
    }
    const body = response.text.trim();
    if (body === "Fails.") {
      throw new IntegrationError("AUTH_FAILED", undefined, response.status);
    }
    if (response.status === 204 || body === "Ok.") {
      return sessionCookieOf(response.setCookies) ?? "";
    }
    throw new IntegrationError(
      "BAD_RESPONSE",
      "The login answer is not qBittorrent's",
      response.status,
    );
  } catch (error) {
    if (error instanceof IntegrationError && error.code === "AUTH_FAILED") {
      rejectedLogins.add(key);
    }
    throw error;
  }
}

/** The session cookie, logging in (once, shared) when there is none. */
function ensureSession(client: ConnectionClient): Promise<string> {
  if (rejectedLogins.has(guardKey(client))) {
    return Promise.reject(new IntegrationError("AUTH_FAILED"));
  }
  return client.session.ensure(() => login(client), SESSION_TTL_MS);
}

function withCookie(cookie: string): Record<string, string> {
  return cookie ? { Cookie: cookie } : {};
}

/**
 * One authenticated GET. In password and bypass mode a 403 with a session that
 * predates this call drops the session and retries once; a 403 on a fresh
 * session (or the retry) is AUTH_FAILED.
 */
async function authedGet(
  client: ConnectionClient,
  request: Omit<ClientRequest, "method" | "headers" | "acceptStatus">,
): Promise<IntegrationResponse> {
  const { secret } = client.connection;
  const mode = authModeOf(secret);
  if (mode === "apiKey") {
    return client.request({ ...request, headers: apiKeyHeader(secret) });
  }

  const send = (cookie: string) =>
    client.request({
      ...request,
      headers: withCookie(cookie),
      acceptStatus: (status) =>
        (status >= 200 && status < 300) || status === 403,
    });
  const fresh = () =>
    mode === "password" ? ensureSession(client) : Promise.resolve("");

  const stored = client.session.get();
  let response = await send(stored ?? (await fresh()));
  if (response.status === 403 && stored !== null) {
    // The session died (idle timeout, restart). Drop it unless a concurrent
    // call already replaced it, then try once more.
    if (client.session.get() === stored) client.session.clear();
    response = await send(client.session.get() ?? (await fresh()));
  }
  if (response.status === 403) {
    throw new IntegrationError("AUTH_FAILED", undefined, 403);
  }
  if (mode === "none") {
    const cookie = sessionCookieOf(response.setCookies);
    if (cookie) client.session.set(cookie, SESSION_TTL_MS);
  }
  return response;
}

/** `GET /api/v2/sync/maindata?rid=0` — always a full snapshot (never a delta:
 *  the sync baseline lives in the session and may be shared). */
export async function fetchMaindata(
  client: ConnectionClient,
): Promise<QbittorrentSnapshot> {
  const response = await authedGet(client, {
    path: "/api/v2/sync/maindata",
    query: { rid: 0 },
    timeoutMs: API_TIMEOUT_MS,
    maxBytes: MAINDATA_MAX_BYTES,
  });
  return parseMaindata(response.json());
}

/** The connection test: the version, read through the same auth path. */
export async function probe(client: ConnectionClient): Promise<ProbeResult> {
  const response = await authedGet(client, {
    path: "/api/v2/app/version",
    timeoutMs: API_TIMEOUT_MS,
  });
  if (isWebPage(response)) {
    throw new IntegrationError(
      "SSO_REDIRECT",
      "The app answered with a web page (a login page?)",
      response.status,
    );
  }
  const version = response.text.trim();
  if (!/^v?\d+\.\d+/.test(version) || version.length > 40) {
    throw new IntegrationError(
      "BAD_RESPONSE",
      "The answer is not a qBittorrent version",
      response.status,
    );
  }
  return { version, authVerified: true };
}
