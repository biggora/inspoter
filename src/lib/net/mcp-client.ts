import {
  Client,
  SdkError,
  SdkErrorCode,
  SdkHttpError,
  StreamableHTTPClientTransport,
  UnauthorizedError,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/client";
import {
  createMcpFetch,
  McpError,
  type McpFetchState,
  type McpOperation,
} from "@/lib/net/mcp-fetch";

// A minimal client for an external MCP server over Streamable HTTP. It owns one
// connection; pooling, caching and what a failure means for a run belong to the
// caller. Every request goes out through createMcpFetch, so the address policy,
// the credential handling and the size cap are not the SDK's to decide, and no
// `authProvider` is ever given: a 401 is a refused credential, not an OAuth
// flow to start.
//
// Timeouts, with one owner each. The SDK's own request timeout (`timeoutMs` per
// call) is the one that decides: it fires first and rejects the call. The
// network timeout inside guardedFetch is only a backstop, set longer, so that a
// request nobody is waiting for cannot hold a socket open for good.
//
// Abandoned requests. In the SDK's default (legacy) protocol era the SDK does
// not abort the HTTP request when it gives up on a call or the caller aborts:
// it only stops waiting (src-4TMN2cj3.mjs:6049, 6073-6086). So every operation
// (connect, a listTools, a callTool) gets its own AbortController, which the
// fetch adds to each of its requests and which is aborted when the operation
// ends, however it ends. A request that outlives its operation therefore dies
// at once, and what it records goes to its own operation, never a later one.
// `close()` aborts whatever is left through the transport.
//
// One operation at a time: the current operation is a single slot, so a second
// call that overlaps the first would have its requests bound to the newer
// operation. B2 calls tools sequentially (runtime.ts:266), so it does not.

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_INIT_TIMEOUT_MS = 10_000;
const BACKSTOP_MARGIN_MS = 5_000;
const MAX_TOOLS = 200;
/** A server whose cursors never end must not keep listTools looping. */
const MAX_PAGES = 50;
/** All pages of one listTools together, whatever each page's timeout. */
const LIST_DEADLINE_MS = 60_000;
const CLIENT_NAME = "inspoter";
const CLIENT_VERSION = "1";

export interface McpClientOptions {
  url: string;
  token: string;
  /** Sent instead of `Authorization: Bearer`, e.g. `x-api-key`. */
  headerName?: string;
  allowInsecureTls: boolean;
  /** Per call (`listTools` page, `callTool`). */
  timeoutMs?: number;
  /** For the `initialize` handshake. */
  initTimeoutMs?: number;
}

export type McpTool = Pick<
  Tool,
  "name" | "description" | "inputSchema" | "annotations"
>;

export interface McpClient {
  listTools(): Promise<McpTool[]>;
  /** A result with `isError: true` is returned, not thrown. */
  callTool(
    name: string,
    args: Record<string, unknown>,
    options?: { signal?: AbortSignal },
  ): Promise<CallToolResult>;
  /** Idempotent; never throws. */
  close(): Promise<void>;
}

/** The one place an SDK or network failure becomes an McpError. */
export function toMcpError(
  error: unknown,
  op: Pick<McpOperation, "failure"> | undefined,
  context: { callerSignal?: AbortSignal; closing?: boolean } = {},
): McpError {
  // Only the caller's own signal proves a caller abort: the SDK reports its
  // own timeout and a caller abort as the same RequestTimeout error.
  if (context.callerSignal?.aborted) return new McpError("MCP_ABORTED");
  // Closed under the operation's feet: the SDK reports ConnectionClosed.
  if (context.closing) return new McpError("MCP_ABORTED");
  if (op?.failure && op.failure !== "MCP_ABORTED") {
    return new McpError(op.failure);
  }
  if (error instanceof McpError) return error;
  if (
    error instanceof UnauthorizedError ||
    (error instanceof SdkHttpError &&
      (error.status === 401 || error.status === 403))
  ) {
    return new McpError("MCP_AUTH_FAILED");
  }
  if (error instanceof SdkError && error.code === SdkErrorCode.RequestTimeout) {
    return new McpError("MCP_TIMEOUT");
  }
  if (error instanceof Error) {
    if (error.name === "TimeoutError") return new McpError("MCP_TIMEOUT");
    if (error.name === "AbortError") return new McpError("MCP_ABORTED");
  }
  // JSON-RPC errors, a wrong content type, any other 4xx or 5xx.
  return new McpError("MCP_PROTOCOL");
}

export async function openMcpClient(
  options: McpClientOptions,
): Promise<McpClient> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const initTimeoutMs = options.initTimeoutMs ?? DEFAULT_INIT_TIMEOUT_MS;
  const state: McpFetchState = { current: undefined };
  let url: URL;
  try {
    url = new URL(options.url);
  } catch {
    // The TypeError would quote the URL.
    throw new McpError("MCP_PROTOCOL");
  }

  const transport = new StreamableHTTPClientTransport(url, {
    fetch: createMcpFetch({
      origin: url,
      token: options.token,
      headerName: options.headerName,
      allowInsecureTls: options.allowInsecureTls,
      timeoutMs: Math.max(timeoutMs, initTimeoutMs) + BACKSTOP_MARGIN_MS,
      state,
    }),
  });
  const client = new Client({ name: CLIENT_NAME, version: CLIENT_VERSION });

  // A stray transport or client error (a reconnect that failed, a late reply)
  // must not become an unhandled rejection. Nothing is taken from it: the
  // fetch records what it knows in its own operation, and the SDK's text may
  // quote the server.
  const swallow = () => {};
  transport.onerror = swallow;
  client.onerror = swallow;

  let closing = false;
  let closed: Promise<void> | undefined;
  const close = () => {
    closing = true;
    return (closed ??= client.close().then(
      () => {},
      () => {},
    ));
  };

  /**
   * One operation: its own context, an optional overall deadline, and the
   * single place an error is normalised. `deadlineMs` gives up with
   * MCP_TIMEOUT even if the SDK has no timeout of its own for some step.
   */
  async function run<T>(
    work: () => Promise<T>,
    {
      callerSignal,
      deadlineMs,
    }: { callerSignal?: AbortSignal; deadlineMs?: number } = {},
  ): Promise<T> {
    const op: McpOperation = {
      failure: undefined,
      controller: new AbortController(),
    };
    state.current = op;
    const onCallerAbort = () => op.controller.abort();
    if (callerSignal?.aborted) onCallerAbort();
    callerSignal?.addEventListener("abort", onCallerAbort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const pending = work();
      if (deadlineMs === undefined) return await pending;
      // `work` may still settle after the deadline; nobody is listening.
      pending.catch(() => {});
      return await Promise.race([
        pending,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new McpError("MCP_TIMEOUT")),
            deadlineMs,
          );
        }),
      ]);
    } catch (error) {
      throw toMcpError(error, op, { callerSignal, closing });
    } finally {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", onCallerAbort);
      op.controller.abort();
    }
  }

  try {
    await run(() => client.connect(transport, { timeout: initTimeoutMs }), {
      deadlineMs: initTimeoutMs,
    });
  } catch (error) {
    await close();
    throw error;
  }

  return {
    listTools() {
      return run(
        async () => {
          const tools: McpTool[] = [];
          let cursor: string | undefined;
          for (let page = 0; page < MAX_PAGES; page++) {
            const result = await client.request(
              {
                method: "tools/list",
                params: cursor === undefined ? {} : { cursor },
              },
              { timeout: timeoutMs },
            );
            for (const tool of result.tools) {
              tools.push({
                name: tool.name,
                description: tool.description,
                inputSchema: tool.inputSchema,
                annotations: tool.annotations,
              });
            }
            cursor = result.nextCursor;
            if (cursor === undefined || tools.length >= MAX_TOOLS) break;
          }
          return tools.slice(0, MAX_TOOLS);
        },
        { deadlineMs: LIST_DEADLINE_MS },
      );
    },

    callTool(name, args, callOptions) {
      return run(
        async () =>
          (await client.callTool(
            { name, arguments: args },
            { timeout: timeoutMs, signal: callOptions?.signal },
          )) as CallToolResult,
        { callerSignal: callOptions?.signal },
      );
    },

    close,
  };
}
