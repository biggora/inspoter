import { env } from "@/lib/config/env";
import { MCP_CLIENT_MARKER_HEADER } from "@/lib/mcp/loopback";
import {
  createAgentPool,
  guardedFetch,
  type FailureFactory,
  type GuardedFailure,
  type GuardedFailureContext,
} from "@/lib/net/guarded-fetch";

// The `fetch` the MCP SDK's Streamable HTTP transport is given, so that every
// byte Inspoter exchanges with an external MCP server goes through the same
// SSRF-safe path as the app widgets (src/lib/net/guarded-fetch.ts).
//
// What differs from integration-fetch.ts:
//
//   - the credential is added here, to the origin-bound headers, so it never
//     follows a redirect — and no redirect is followed at all: a POST that
//     guardedFetch re-sent as a GET after a 301-303 would be wrong, and an MCP
//     endpoint that moved is a configuration error the operator should see;
//   - the response body is capped, and what goes wrong is reported through
//     McpError codes the caller can show without echoing the upstream's words
//     or the URL (which may carry a secret in its path or query);
//   - GET is answered locally, see below.

export type McpErrorCode =
  | "MCP_UNREACHABLE"
  | "MCP_TIMEOUT"
  | "MCP_AUTH_FAILED"
  | "MCP_PROTOCOL"
  | "MCP_TOO_LARGE"
  | "MCP_ABORTED";

const MESSAGES: Record<McpErrorCode, string> = {
  MCP_UNREACHABLE: "The MCP server could not be reached.",
  MCP_TIMEOUT: "The MCP server did not answer in time.",
  MCP_AUTH_FAILED: "The MCP server refused the credentials.",
  MCP_PROTOCOL: "The MCP server gave an unexpected response.",
  MCP_TOO_LARGE: "The MCP server response is too large.",
  MCP_ABORTED: "The request to the MCP server was cancelled.",
};

/** A fixed English sentence per code: never the URL, token or upstream text. */
export class McpError extends Error {
  readonly code: McpErrorCode;

  constructor(code: McpErrorCode) {
    super(MESSAGES[code]);
    this.name = "McpError";
    this.code = code;
  }
}

export const MCP_MAX_RESPONSE_BYTES = 1_048_576;

/**
 * What one operation (connect, a listTools, a callTool) has seen. The SDK does
 * not abort a request it has given up on, so a request can outlive its
 * operation; each fetch therefore records only into the operation that was
 * current when it started, never into a later one.
 */
export interface McpOperation {
  /** The first failure of this operation's own requests. The SDK wraps errors
   *  raised while it reads a body, so the code is kept here as well. */
  failure: McpErrorCode | undefined;
  /** Aborts this operation's requests, abandoned ones included. */
  controller: AbortController;
}

export interface McpFetchState {
  current: McpOperation | undefined;
}

export type McpFetch = (
  url: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface McpFetchOptions {
  /** The MCP endpoint; any request to another origin is refused. */
  origin: URL;
  token: string;
  /** Sent instead of `Authorization: Bearer`, e.g. `x-api-key`. */
  headerName?: string;
  allowInsecureTls: boolean;
  timeoutMs: number;
  state: McpFetchState;
}

export function mcpCodeForFailure(kind: GuardedFailure): McpErrorCode {
  switch (kind) {
    case "protocol":
      return "MCP_PROTOCOL";
    case "blocked":
      // A refusal by address policy; it has no code of its own.
      return "MCP_UNREACHABLE";
    case "timeout":
      return "MCP_TIMEOUT";
    case "aborted":
      return "MCP_ABORTED";
    case "tls":
    case "unreachable":
      return "MCP_UNREACHABLE";
    case "redirect-missing":
    case "redirect-limit":
    case "redirect-invalid":
    case "redirect-other-host":
    case "redirect-other-origin":
      return "MCP_PROTOCOL";
    case "too-large":
      return "MCP_TOO_LARGE";
  }
}

const fail: FailureFactory = (kind) => new McpError(mcpCodeForFailure(kind));

const context: GuardedFailureContext = {
  fail,
  isOwnError: (error) => error instanceof McpError,
};

const agentFor = createAgentPool(() => new McpError("MCP_UNREACHABLE"));

/** Statuses a Response cannot be constructed with a body for. */
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

function record(op: McpOperation | undefined, code: McpErrorCode): McpError {
  if (op) op.failure ??= code;
  return new McpError(code);
}

/**
 * JSON-RPC notifications have no `id`. They are best-effort and can start after
 * their operation has ended (`notifications/cancelled` is sent as the SDK gives
 * up on a call), so they are bound to no operation: not aborted with one, and
 * not able to fail one.
 */
function isNotification(body: unknown): boolean {
  if (typeof body !== "string") return false;
  try {
    const message = JSON.parse(body) as Record<string, unknown> | null;
    return (
      typeof message === "object" &&
      message !== null &&
      "method" in message &&
      !("id" in message)
    );
  } catch {
    return false;
  }
}

/** Longest a notification may take; it is not worth a call's whole timeout. */
const NOTIFICATION_TIMEOUT_MS = 5_000;

/** What a failed body read means, given who may have cancelled it. */
function readFailure(error: unknown, signal: AbortSignal | undefined) {
  if (error instanceof McpError) return error.code;
  if (signal?.aborted) return "MCP_ABORTED";
  if (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  ) {
    return "MCP_TIMEOUT";
  }
  return "MCP_UNREACHABLE";
}

/** The body, erroring with MCP_TOO_LARGE once it passes the cap. */
function capBody(
  body: ReadableStream<Uint8Array>,
  op: McpOperation | undefined,
  signal: AbortSignal | undefined,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let total = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        total += value.byteLength;
        if (total > MCP_MAX_RESPONSE_BYTES) {
          await reader.cancel().catch(() => {});
          controller.error(record(op, "MCP_TOO_LARGE"));
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        controller.error(record(op, readFailure(error, signal)));
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

export function createMcpFetch(options: McpFetchOptions): McpFetch {
  const { state } = options;
  const authName = options.headerName ?? "Authorization";
  const authValue = options.headerName
    ? options.token
    : `Bearer ${options.token}`;

  return async (input, init) => {
    const method = (init?.method ?? "GET").toUpperCase();

    // Inspoter does not use server-initiated messages, and the SDK opens this
    // GET after `notifications/initialized` to listen for them. Left to reach
    // the network it would be an open stream the timeout cuts, which the SDK
    // then reconnects, in a loop. A 405 is the answer it takes as "none".
    if (method === "GET") return new Response(null, { status: 405 });

    const notification = isNotification(init?.body);
    const op = notification ? undefined : state.current;

    // Everything that can throw a TypeError quoting its input (the URL, the
    // token inside a header value) is built here, so none of it escapes.
    let url: URL;
    let headers: Headers;
    try {
      url = new URL(input);
      // Only the endpoint's own origin may be called, and only with a string
      // body (what the SDK sends): anything else is not the protocol we speak.
      if (
        url.origin !== options.origin.origin ||
        (init?.body != null && typeof init.body !== "string")
      ) {
        throw new McpError("MCP_PROTOCOL");
      }
      // Headers accepts all three shapes (Headers, tuples, record).
      headers = new Headers(init?.headers);
      headers.set(authName, authValue);
      // After the SDK's headers and the credential, so neither can replace
      // it. /api/mcp reads its presence (any value) and then lists no
      // token-only tool, so an agent that reaches this Inspoter through a
      // saved server cannot call its configuration tools (AC-AGT-015).
      headers.set(MCP_CLIENT_MARKER_HEADER, "1");
    } catch {
      throw record(op, "MCP_PROTOCOL");
    }

    const signals = [init?.signal, op?.controller.signal].filter(
      (signal): signal is AbortSignal => !!signal,
    );
    const signal = signals.length > 0 ? AbortSignal.any(signals) : undefined;

    let response: Response;
    try {
      ({ response } = await guardedFetch(url, {
        ...context,
        method,
        baseHeaders: { "User-Agent": "Inspoter-MCP/1" },
        // Origin-bound: a redirect is refused anyway, but a credential must
        // never be one `baseHeaders` entry away from leaving.
        headers: Object.fromEntries(headers),
        body: init?.body ?? undefined,
        refuseCrossOrigin: true,
        maxRedirects: 0,
        blockPrivate: env.INTEGRATIONS_BLOCK_PRIVATE,
        dispatcher: agentFor(
          env.INTEGRATIONS_BLOCK_PRIVATE,
          options.allowInsecureTls,
        ),
        signal,
        timeoutMs: notification
          ? Math.min(options.timeoutMs, NOTIFICATION_TIMEOUT_MS)
          : options.timeoutMs,
      }));
    } catch (error) {
      throw record(
        op,
        error instanceof McpError ? error.code : "MCP_UNREACHABLE",
      );
    }

    if (response.status === 401 || response.status === 403) {
      // The response still goes back, so the SDK behaves as it normally does;
      // the code is for whoever has to explain what it threw.
      if (op) op.failure ??= "MCP_AUTH_FAILED";
    }

    const declared = Number(response.headers.get("content-length"));
    if (declared > MCP_MAX_RESPONSE_BYTES) {
      await response.body?.cancel().catch(() => {});
      throw record(op, "MCP_TOO_LARGE");
    }

    const body =
      response.body === null || NULL_BODY_STATUSES.has(response.status)
        ? null
        : capBody(response.body, op, signal);
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };
}
