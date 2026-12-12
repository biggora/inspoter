import type { LookupFunction } from "node:net";
import { env } from "@/lib/config/env";
import {
  createAgentPool,
  createGuardedLookupWith,
  isBlockedAddress,
  guardedFetch,
  readBodyBytes,
  type FailureFactory,
  type GuardedFailureContext,
} from "@/lib/net/guarded-fetch";

// Outbound fetch for the dashboard feed widgets (RSS and YouTube). Unlike the
// weather call, the URL here is typed by an operator, so this is the one place
// that has to decide what an operator-supplied URL may reach.
//
// The address policy (what is never reachable, the DNS-rebinding-safe lookup,
// hand-followed redirects, the shared deadline) is implemented once in
// src/lib/net/guarded-fetch.ts and documented there; the self-hosted app
// widgets use the same core through src/lib/net/integration-fetch.ts. This
// module keeps what is feed-specific: the limits (8 s, 3 redirects, 2 MB), the
// error type and its messages, and charset decoding.
//
// Callers get the body text only. Error messages never quote the response.

const REQUEST_TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 3;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const USER_AGENT = "Inspoter-Feeds/1";
const ACCEPT =
  "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5";

export class FeedUnavailableError extends Error {
  readonly code = "FEED_UNAVAILABLE" as const;
  /** The HTTP status behind the failure, when there was one. */
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "FeedUnavailableError";
    this.status = status;
  }
}

export interface FetchFeedOptions {
  headers?: Record<string, string>;
  /** Defaults to env.DASHBOARD_FEEDS_BLOCK_PRIVATE. */
  blockPrivate?: boolean;
}

export const isBlockedFeedAddress = isBlockedAddress;

const HOST_NOT_ALLOWED = "Feed host is not allowed";

/**
 * A `net` DNS lookup that fails when any resolved address is blocked. Exported
 * so the rebinding guard can be tested without a socket.
 */
export function createGuardedLookup(blockPrivate: boolean): LookupFunction {
  return createGuardedLookupWith(
    blockPrivate,
    () => new FeedUnavailableError(HOST_NOT_ALLOWED),
  );
}

const MESSAGES = {
  protocol: "Feed URL must use http or https",
  blocked: HOST_NOT_ALLOWED,
  timeout: "Feed request timed out",
  // fetchFeed passes no signal, so this cannot occur; same as a timeout.
  aborted: "Feed request timed out",
  tls: "Could not reach the feed host",
  unreachable: "Could not reach the feed host",
  "redirect-limit": "Feed redirected too many times",
  "redirect-invalid": "Feed redirected to an invalid URL",
  "redirect-other-host": "Feed redirected to another host",
  "redirect-other-origin": "Feed redirected to another origin",
  "too-large": "Feed is larger than 2 MB",
} as const;

const fail: FailureFactory = (kind, status) =>
  new FeedUnavailableError(
    kind === "redirect-missing"
      ? `Feed responded with ${status}`
      : MESSAGES[kind],
  );

const context: GuardedFailureContext = {
  fail,
  isOwnError: (error) => error instanceof FeedUnavailableError,
};

const agentFor = createAgentPool(
  () => new FeedUnavailableError(HOST_NOT_ALLOWED),
);

// Feeds from older CMSes still ship windows-1251 / ISO-8859-x. The charset the
// server declares wins; without one, the XML prolog (<?xml ... encoding="..."?>)
// names it; anything unknown falls back to UTF-8.
function charsetOf(
  bytes: Buffer,
  contentType: string | null,
): string | undefined {
  const declared = /charset=["']?([\w.:-]+)/i.exec(contentType ?? "")?.[1];
  if (declared) return declared;
  // The prolog is ASCII in every charset a feed uses, so latin1 reads it as is.
  const prolog = bytes.subarray(0, 256).toString("latin1");
  return /^(?:\xEF\xBB\xBF)?\s*<\?xml[^>]*encoding=["']([\w.:-]+)/.exec(
    prolog,
  )?.[1];
}

function decode(bytes: Buffer, contentType: string | null): string {
  const charset = charsetOf(bytes, contentType);
  try {
    return new TextDecoder(charset ?? "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

export async function fetchFeedText(
  url: URL,
  options: FetchFeedOptions = {},
): Promise<{ text: string; finalUrl: URL }> {
  const blockPrivate =
    options.blockPrivate ?? env.DASHBOARD_FEEDS_BLOCK_PRIVATE;

  const { response, finalUrl } = await guardedFetch(url, {
    ...context,
    baseHeaders: { "User-Agent": USER_AGENT, Accept: ACCEPT },
    // Caller headers (a cookie, say) belong to the host they were written for;
    // a redirect to another origin does not get them.
    headers: options.headers,
    blockPrivate,
    dispatcher: agentFor(blockPrivate),
    timeoutMs: REQUEST_TIMEOUT_MS,
    maxRedirects: MAX_REDIRECTS,
  });

  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new FeedUnavailableError(
      `Feed responded with ${response.status}`,
      response.status,
    );
  }

  const bytes = await readBodyBytes(response, MAX_BODY_BYTES, context);
  return {
    text: decode(bytes, response.headers.get("content-type")),
    finalUrl,
  };
}
