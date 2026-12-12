import { env } from "@/lib/config/env";
import {
  IntegrationError,
  type IntegrationErrorCode,
} from "@/lib/dashboards/integrations/core/errors";
import {
  createAgentPool,
  guardedFetch,
  readBodyBytes,
  type FailureFactory,
  type GuardedFailureContext,
} from "@/lib/net/guarded-fetch";

// Outbound HTTP for the self-hosted app widgets (AdGuard Home, Radarr,
// qBittorrent, ...). The address policy — LAN allowed, link-local and cloud
// metadata never, DNS-rebinding-safe lookup, every redirect hop re-validated —
// is the one the feed widgets use (src/lib/net/guarded-fetch.ts), driven by the
// policy as the feeds but its own switch, INTEGRATIONS_BLOCK_PRIVATE (private
// addresses are allowed by default — the apps live on the LAN). What differs here:
//
//   - requests carry method, JSON / form bodies and caller headers (X-Api-Key,
//     Basic auth, a session Cookie), and may trust a self-signed certificate
//     for one connection (`allowInsecureTls`), since LAN apps rarely have
//     a public one;
//   - failures are IntegrationError with a stable code the widget error card
//     localises (UNREACHABLE / TIMEOUT / AUTH_FAILED / BAD_RESPONSE /
//     HOST_BLOCKED / TLS_ERROR), never the upstream's own words;
//   - the response is returned with its status and Set-Cookie values, because a
//     login (qBittorrent's SID) lives in them.
//
// Callers get an IntegrationResponse; nothing here caches — see
// src/lib/dashboards/integrations/core/client.ts.

const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 3;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
/** A hard ceiling: a per-app override cannot ask for an unbounded read. */
const MAX_BYTES_CEILING = 16 * 1024 * 1024;
const USER_AGENT = "Inspoter-Integrations/1";

export interface IntegrationRequest {
  /** The connection's base URL: origin plus an optional path prefix. */
  baseUrl: string;
  /** Path under the base URL, with or without a leading slash. */
  path: string;
  query?: Record<string, string | number | boolean | null | undefined>;
  method?: "GET" | "POST" | "PUT" | "DELETE";
  headers?: Record<string, string>;
  /** Serialised as JSON; sets Content-Type unless a header already has one. */
  json?: unknown;
  /** Serialised as application/x-www-form-urlencoded (qBittorrent's login). */
  form?: Record<string, string>;
  allowInsecureTls?: boolean;
  timeoutMs?: number;
  maxBytes?: number;
  /** Which statuses are not failures. Default: 2xx. */
  acceptStatus?: (status: number) => boolean;
  /** Defaults to env.INTEGRATIONS_BLOCK_PRIVATE. */
  blockPrivate?: boolean;
}

export interface IntegrationResponse {
  status: number;
  headers: Headers;
  text: string;
  /** The raw body (images and other binary answers). */
  bytes: Buffer;
  /** Every Set-Cookie header, unparsed. */
  setCookies: string[];
  finalUrl: URL;
  /** Parses the body; a web page is SSO_REDIRECT, other non-JSON BAD_RESPONSE. */
  json<T = unknown>(): T;
}

const FAILURE_CODES: Record<
  | "protocol"
  | "blocked"
  | "timeout"
  | "aborted"
  | "tls"
  | "unreachable"
  | "redirect-missing"
  | "redirect-limit"
  | "redirect-invalid"
  | "redirect-other-host"
  | "redirect-other-origin"
  | "too-large",
  IntegrationErrorCode
> = {
  protocol: "HOST_BLOCKED",
  blocked: "HOST_BLOCKED",
  timeout: "TIMEOUT",
  // integrationFetch passes no signal, so this cannot occur; same as a timeout.
  aborted: "TIMEOUT",
  tls: "TLS_ERROR",
  unreachable: "UNREACHABLE",
  "redirect-missing": "BAD_RESPONSE",
  "redirect-limit": "BAD_RESPONSE",
  "redirect-invalid": "BAD_RESPONSE",
  // Behind an SSO proxy (Authentik, Authelia) an unauthenticated API call is
  // answered with a redirect to the login host.
  "redirect-other-host": "SSO_REDIRECT",
  "redirect-other-origin": "BAD_RESPONSE",
  "too-large": "BAD_RESPONSE",
};

const fail: FailureFactory = (kind, status) =>
  new IntegrationError(
    FAILURE_CODES[kind],
    kind === "redirect-other-origin"
      ? "The app redirected to another scheme or port (use that address)"
      : undefined,
    status,
  );

const context: GuardedFailureContext = {
  fail,
  isOwnError: (error) => error instanceof IntegrationError,
};

const agentFor = createAgentPool(() => new IntegrationError("HOST_BLOCKED"));

/**
 * `baseUrl` + `path` + `query`, keeping the base's path prefix (an app behind a
 * reverse proxy at /radarr). The base must be a plain http(s) origin.
 */
export function buildIntegrationUrl(
  baseUrl: string,
  path: string,
  query?: IntegrationRequest["query"],
): URL {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new IntegrationError("HOST_BLOCKED", "The app URL is not valid");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new IntegrationError("HOST_BLOCKED", "The app URL must be http(s)");
  }
  url.hash = "";
  url.search = "";
  const prefix = url.pathname.replace(/\/+$/, "");
  url.pathname = `${prefix}/${path.replace(/^\/+/, "")}`;
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null) continue;
    url.searchParams.set(key, String(value));
  }
  // Seerr's search takes `%20` for a space and `%2A` for `*` (not `+`); both
  // are lossless, since a literal `+` is already `%2B`.
  url.search = url.search.replace(/\+/g, "%20").replace(/\*/g, "%2A");
  return url;
}

function statusError(status: number): IntegrationError {
  if (status === 401 || status === 403) {
    return new IntegrationError("AUTH_FAILED", undefined, status);
  }
  return new IntegrationError(
    "BAD_RESPONSE",
    `The app responded with ${status}`,
    status,
  );
}

export async function integrationFetch(
  request: IntegrationRequest,
): Promise<IntegrationResponse> {
  const blockPrivate = request.blockPrivate ?? env.INTEGRATIONS_BLOCK_PRIVATE;
  const url = buildIntegrationUrl(request.baseUrl, request.path, request.query);

  const headers: Record<string, string> = { ...request.headers };
  const hasHeader = (name: string) =>
    Object.keys(headers).some((key) => key.toLowerCase() === name);
  let body: string | undefined;
  if (request.json !== undefined) {
    body = JSON.stringify(request.json);
    if (!hasHeader("content-type"))
      headers["Content-Type"] = "application/json";
  } else if (request.form) {
    body = new URLSearchParams(request.form).toString();
    if (!hasHeader("content-type")) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
    }
  }

  const { response, finalUrl } = await guardedFetch(url, {
    ...context,
    method: request.method ?? "GET",
    baseHeaders: { "User-Agent": USER_AGENT, Accept: "application/json" },
    headers,
    body,
    blockPrivate,
    dispatcher: agentFor(blockPrivate, request.allowInsecureTls),
    timeoutMs: Math.min(
      request.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      MAX_TIMEOUT_MS,
    ),
    maxRedirects: MAX_REDIRECTS,
    refuseCrossOrigin: true,
  });

  const accepted = request.acceptStatus ?? ((s) => s >= 200 && s < 300);
  if (!accepted(response.status)) {
    await response.body?.cancel().catch(() => {});
    throw statusError(response.status);
  }

  const bytes = await readBodyBytes(
    response,
    Math.min(request.maxBytes ?? DEFAULT_MAX_BYTES, MAX_BYTES_CEILING),
    context,
  );
  const text = bytes.toString("utf8");
  return {
    status: response.status,
    headers: response.headers,
    text,
    bytes,
    setCookies: response.headers.getSetCookie(),
    finalUrl,
    json<T>() {
      try {
        return JSON.parse(text) as T;
      } catch {
        // A web page where an API answer was expected is almost always a login
        // page from a proxy in front of the app.
        const html =
          /html/i.test(response.headers.get("content-type") ?? "") ||
          /^\s*</.test(text);
        throw new IntegrationError(
          html ? "SSO_REDIRECT" : "BAD_RESPONSE",
          html
            ? "The app answered with a web page (a login page?)"
            : "The app did not return JSON",
          response.status,
        );
      }
    },
  };
}
