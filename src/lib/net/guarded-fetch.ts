import { lookup as dnsLookup } from "node:dns";
import { isIP, type LookupFunction } from "node:net";
import * as ipaddr from "ipaddr.js";
import { Agent } from "undici";

// The SSRF-safe transport shared by every outbound call whose URL an operator
// typed: the RSS / YouTube feed widgets (src/lib/net/feed-fetch.ts) and the
// self-hosted app widgets (src/lib/net/integration-fetch.ts). Each of those
// keeps its own error type, messages and limits; what lives here is the part
// that must be identical everywhere, so the policy cannot drift between them.
//
// Policy: Inspoter is self-hosted, and what an operator points a widget at is
// usually on their own LAN (a local n8n, Radarr on a NAS), so private and
// loopback addresses are allowed by default. What is never reachable is the
// class of address that has no business being a widget host: link-local (which
// holds the cloud metadata endpoint 169.254.169.254), unspecified, broadcast,
// multicast and reserved ranges, plus the three metadata endpoints that sit
// outside link-local (Alibaba 100.100.100.200, AWS and GCP over IPv6). IPv6
// forms that carry an IPv4 address (IPv4-mapped, NAT64, IPv4-translated) are
// judged by the IPv4 address inside. DASHBOARD_FEEDS_BLOCK_PRIVATE additionally
// refuses private, loopback, unique-local, deprecated site-local and
// carrier-grade-NAT addresses for deployments that want public hosts only.
//
// The address check runs inside the socket's DNS lookup, not before it, so it
// applies to the address the connection really uses — a hostname that resolves
// to a public address when checked and a private one when connected (DNS
// rebinding) cannot slip through. Literal-IP hosts skip DNS entirely, so they
// are checked up front. Redirects are followed by hand so every hop is
// re-validated, and the whole exchange shares one deadline.
//
// Callers describe failures through `fail`, which builds *their* error type, so
// this module stays free of any feed- or app-specific vocabulary.

/** Ranges refused in every deployment. */
const ALWAYS_BLOCKED_RANGES = new Set([
  "linkLocal",
  "unspecified",
  "broadcast",
  "multicast",
  "reserved",
]);

/** Ranges additionally refused when DASHBOARD_FEEDS_BLOCK_PRIVATE is on. */
const PRIVATE_RANGES = new Set([
  "private",
  "loopback",
  "uniqueLocal",
  "carrierGradeNat",
  "deprecatedSiteLocal",
]);

/** Metadata endpoints that are not link-local, so no range rule catches them. */
const ALWAYS_BLOCKED_ADDRESSES = new Set(
  ["100.100.100.200", "fd00:ec2::254", "fd20:ce::254"].map((address) =>
    ipaddr.parse(address).toNormalizedString(),
  ),
);

/** IPv6 ranges whose last 32 bits are an IPv4 address. */
const EMBEDDED_IPV4_RANGES = new Set(["rfc6052", "rfc6145"]);

export function isBlockedAddress(ip: string, blockPrivate: boolean): boolean {
  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.parse(ip);
  } catch {
    return true;
  }
  // ::ffff:127.0.0.1 reaches the same host as 127.0.0.1, and 64:ff9b::a9fe:a9fe
  // (NAT64) reaches 169.254.169.254, so these are judged as the IPv4 inside.
  if (parsed.kind() === "ipv6") {
    const v6 = parsed as ipaddr.IPv6;
    if (v6.isIPv4MappedAddress()) {
      parsed = v6.toIPv4Address();
    } else if (EMBEDDED_IPV4_RANGES.has(v6.range())) {
      const [hi, lo] = v6.parts.slice(6);
      parsed = new ipaddr.IPv4([hi >> 8, hi & 0xff, lo >> 8, lo & 0xff]);
    }
  }
  if (ALWAYS_BLOCKED_ADDRESSES.has(parsed.toNormalizedString())) return true;
  const range = parsed.range();
  if (ALWAYS_BLOCKED_RANGES.has(range)) return true;
  return blockPrivate && PRIVATE_RANGES.has(range);
}

/**
 * A `net` DNS lookup that fails with `refuse()` when any resolved address is
 * blocked. Exported so the rebinding guard can be tested without a socket.
 */
export function createGuardedLookupWith(
  blockPrivate: boolean,
  refuse: () => Error,
): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) {
        callback(error, "", 4);
        return;
      }
      if (
        addresses.length === 0 ||
        addresses.some((a) => isBlockedAddress(a.address, blockPrivate))
      ) {
        callback(refuse(), "", 4);
        return;
      }
      if (options.all) {
        (callback as unknown as (e: null, a: typeof addresses) => void)(
          null,
          addresses,
        );
      } else {
        callback(null, addresses[0].address, addresses[0].family);
      }
    });
  };
}

/**
 * Pooled undici agents for one consumer. A fresh Agent per request would leak
 * its connection pool, so one is kept per policy: blocking private addresses or
 * not, and verifying TLS or not (a LAN app behind a self-signed certificate).
 */
export function createAgentPool(
  refuse: () => Error,
): (blockPrivate: boolean, allowInsecureTls?: boolean) => Agent {
  const agents = new Map<string, Agent>();
  return (blockPrivate, allowInsecureTls = false) => {
    const key = `${blockPrivate}:${allowInsecureTls}`;
    let agent = agents.get(key);
    if (!agent) {
      agent = new Agent({
        connect: {
          lookup: createGuardedLookupWith(blockPrivate, refuse),
          ...(allowInsecureTls ? { rejectUnauthorized: false } : {}),
        },
      });
      agents.set(key, agent);
    }
    return agent;
  };
}

export type GuardedFailure =
  | "protocol"
  | "blocked"
  | "timeout"
  /** The caller's own `signal` aborted; unlike "timeout", the caller knows why. */
  | "aborted"
  | "tls"
  | "unreachable"
  | "redirect-missing"
  | "redirect-limit"
  | "redirect-invalid"
  /** Only raised when `refuseCrossOrigin` is set. */
  | "redirect-other-host"
  | "redirect-other-origin"
  | "too-large";

/** How a caller turns a failure into its own error type. */
export type FailureFactory = (kind: GuardedFailure, status?: number) => Error;

/** TLS verification failures, as undici / Node surface them on `cause.code`. */
const TLS_ERROR_CODES = new Set([
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "ERR_SSL_WRONG_VERSION_NUMBER",
]);

export interface GuardedFailureContext {
  fail: FailureFactory;
  /** True for the caller's own error type, so a refusal raised inside the DNS
   *  lookup (which undici wraps in a generic "fetch failed") surfaces as is. */
  isOwnError: (error: unknown) => boolean;
}

export function describeNetworkError(
  error: unknown,
  { fail, isOwnError }: GuardedFailureContext,
): Error {
  if (isOwnError(error)) return error as Error;
  if (error instanceof Error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      return fail("timeout");
    }
    const cause = error.cause;
    if (isOwnError(cause)) return cause as Error;
    const code = (cause as { code?: unknown } | undefined)?.code;
    if (typeof code === "string" && TLS_ERROR_CODES.has(code)) {
      return fail("tls");
    }
  }
  return fail("unreachable");
}

function assertAllowedUrl(
  url: URL,
  blockPrivate: boolean,
  fail: FailureFactory,
): void {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw fail("protocol");
  }
  // WHATWG URL wraps IPv6 literals in brackets.
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) !== 0 && isBlockedAddress(host, blockPrivate)) {
    throw fail("blocked");
  }
}

export interface GuardedFetchOptions extends GuardedFailureContext {
  method?: string;
  /** Sent on every hop (User-Agent, Accept). */
  baseHeaders?: Record<string, string>;
  /** Bound to the first URL's origin: a redirect elsewhere does not get them,
   *  because a cookie or API key belongs to the host it was written for. */
  headers?: Record<string, string>;
  /** Dropped when a redirect turns the request into a GET. */
  body?: string;
  /**
   * Do not follow a redirect to another origin; fail with
   * "redirect-other-host" (a different hostname — typically an SSO login page)
   * or "redirect-other-origin" (same host, other scheme or port) instead.
   * Credentials never travel across origins either way; a keyed request that
   * is redirected away cannot succeed, and the caller wants to say why.
   */
  refuseCrossOrigin?: boolean;
  blockPrivate: boolean;
  dispatcher: Agent;
  timeoutMs: number;
  maxRedirects: number;
  /** Cancels the exchange; reported as "aborted", not "timeout". */
  signal?: AbortSignal;
}

/**
 * Fetches `url`, following redirects by hand and re-validating every hop.
 * Returns the first non-redirect response unread — status handling and body
 * reading are the caller's, since "what is an error" differs per consumer.
 */
export async function guardedFetch(
  url: URL,
  options: GuardedFetchOptions,
): Promise<{ response: Response; finalUrl: URL }> {
  const { blockPrivate, fail } = options;
  const timeoutSignal = AbortSignal.timeout(options.timeoutMs);
  const signal = options.signal
    ? AbortSignal.any([timeoutSignal, options.signal])
    : timeoutSignal;
  const origin = url.origin;

  let current = url;
  let method = options.method ?? "GET";
  let body = options.body;
  let callerHeaders = options.headers ?? {};

  for (let hop = 0; ; hop++) {
    assertAllowedUrl(current, blockPrivate, fail);

    const sendCallerHeaders = current.origin === origin ? callerHeaders : {};
    let response: Response;
    try {
      response = await fetch(current, {
        method,
        ...(body === undefined ? {} : { body }),
        redirect: "manual",
        signal,
        // Next would otherwise apply its own fetch cache to this call; the TTL
        // caches of the consumers are the one place caching happens.
        cache: "no-store",
        headers: { ...options.baseHeaders, ...sendCallerHeaders },
        dispatcher: options.dispatcher,
      } as RequestInit);
    } catch (error) {
      // Checked first: describeNetworkError reads every AbortError as a timeout.
      if (options.signal?.aborted) throw fail("aborted");
      throw describeNetworkError(error, options);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {});
      if (!location) throw fail("redirect-missing", response.status);
      if (hop >= options.maxRedirects) throw fail("redirect-limit");
      try {
        current = new URL(location, current);
      } catch {
        throw fail("redirect-invalid");
      }
      if (options.refuseCrossOrigin && current.origin !== origin) {
        throw fail(
          current.hostname === url.hostname
            ? "redirect-other-origin"
            : "redirect-other-host",
          response.status,
        );
      }
      // 301/302/303 turn a POST into a GET without a body, as browsers do;
      // 307/308 replay the request unchanged.
      if (
        method !== "GET" &&
        method !== "HEAD" &&
        [301, 302, 303].includes(response.status)
      ) {
        method = "GET";
        body = undefined;
        callerHeaders = Object.fromEntries(
          Object.entries(callerHeaders).filter(
            ([name]) =>
              !["content-type", "content-length"].includes(name.toLowerCase()),
          ),
        );
      }
      continue;
    }

    return { response, finalUrl: current };
  }
}

/** Reads a response body, refusing more than `maxBytes`. */
export async function readBodyBytes(
  response: Response,
  maxBytes: number,
  context: GuardedFailureContext,
): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length"));
  if (declared > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw context.fail("too-large");
  }

  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw context.fail("too-large");
      }
      chunks.push(value);
    }
  } catch (error) {
    throw describeNetworkError(error, context);
  }
  return Buffer.concat(chunks);
}
