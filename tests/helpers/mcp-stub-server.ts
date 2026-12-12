import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

// A server written by hand to behave like DueNoted's
// MCP route (plan §7.4), over real loopback sockets. It deliberately does not
// use the SDK's own server: that would only show the SDK talking to itself.
//
//   - POST only, with a JSON body; GET is 405; a batch is 400;
//   - application/json answers, never SSE; no Mcp-Session-Id;
//   - `ping` is a JSON-RPC -32601; an unknown notification is HTTP 200 with a
//     JSON-RPC error body (not 202); `notifications/initialized` is 202;
//   - Authorization: Bearer <token>, else 401.
//
// Shared by the client contract test and the MCP server service tests.

export const TOKEN = "good-token";
export const ONE_MIB = 1_048_576;

export interface Seen {
  http: string;
  rpc?: string;
  /** The tool a tools/call named. */
  tool?: string;
  /** When the client closed the connection before the server had answered. */
  abortedAt?: number;
}

export interface Fake {
  /** The tool lists of the two tools/list pages; mutate to change them. */
  tools: StubTools;
  url: string;
  seen: Seen[];
  /** Set to make `notifications/initialized` go unanswered. */
  hang: { initialized: boolean };
  count(rpc: string): number;
  /** The last tools/call for `tool`. */
  call(tool: string): Seen | undefined;
  close(): Promise<void>;
}

function reply(res: ServerResponse, status: number, body?: unknown) {
  if (body === undefined) {
    res.writeHead(status).end();
    return;
  }
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function rpcResult(id: unknown, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id: unknown, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

/** Appears only in what the server sends; it must never reach an error. */
export const MARKER = "SECRET-MARKER-123";

export interface StubTool {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

export interface StubTools {
  p1: StubTool[];
  p2: StubTool[];
}

function defaultTools(): StubTools {
  return {
    p1: [
      {
        name: "echo",
        description: "Echoes text",
        inputSchema: {
          type: "object",
          properties: { text: { type: "string" } },
        },
        annotations: { readOnlyHint: true },
      },
      { name: "slow", inputSchema: { type: "object" } },
    ],
    p2: [{ name: "huge", inputSchema: { type: "object" } }],
  };
}

function handleCall(
  id: unknown,
  params: { name?: string; arguments?: Record<string, unknown> },
  res: ServerResponse,
) {
  const huge = {
    content: [{ type: "text", text: "x".repeat(ONE_MIB + 1024) }],
  };
  switch (params.name) {
    case "boom":
      reply(res, 500, rpcError(id, -32603, `internal ${MARKER}`));
      return;
    case "rpcerror":
      reply(res, 200, rpcError(id, -32602, `bad arguments ${MARKER}`));
      return;
    case "delayed":
      setTimeout(
        () => reply(res, 200, rpcError(id, -32602, "late rpc error")),
        600,
      );
      return;
    case "lateslow":
      // Answered long after a caller has stopped waiting.
      setTimeout(() => {
        if (!res.destroyed) reply(res, 200, rpcResult(id, huge));
      }, 1_300);
      return;
    case "sse":
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(
        `event: message\ndata: ${JSON.stringify(rpcResult(id, huge))}\n\n`,
      );
      return;
    case "echo": {
      const text = String(params.arguments?.text ?? "");
      reply(
        res,
        200,
        rpcResult(id, {
          content: [{ type: "text", text: `echo: ${text}` }],
          isError: params.arguments?.fail === true,
        }),
      );
      return;
    }
    case "huge":
      reply(
        res,
        200,
        rpcResult(id, {
          content: [{ type: "text", text: "x".repeat(ONE_MIB + 1024) }],
        }),
      );
      return;
    case "slow":
      // Never answered: the connection stays open until the test ends.
      return;
    default:
      reply(res, 200, rpcError(id, -32602, "Unknown tool"));
  }
}

function handle(
  req: IncomingMessage,
  res: ServerResponse,
  seen: Seen[],
  hang: { initialized: boolean },
  tools: StubTools,
) {
  if (req.method !== "POST") {
    seen.push({ http: req.method ?? "?" });
    reply(res, 405);
    return;
  }
  const chunks: Buffer[] = [];
  req.on("data", (chunk: Buffer) => chunks.push(chunk));
  req.on("end", () => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      seen.push({ http: "POST", rpc: "(unauthorized)" });
      reply(res, 401, { error: "unauthorized" });
      return;
    }
    let message: {
      id?: unknown;
      method?: string;
      params?: Record<string, unknown>;
    };
    try {
      message = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      seen.push({ http: "POST", rpc: "(unparsable)" });
      reply(res, 400, rpcError(null, -32700, "Parse error"));
      return;
    }
    if (Array.isArray(message)) {
      seen.push({ http: "POST", rpc: "(batch)" });
      reply(res, 400, rpcError(null, -32600, "Batch not supported"));
      return;
    }
    const entry: Seen = {
      http: "POST",
      rpc: message.method,
      tool:
        message.method === "tools/call"
          ? String((message.params as { name?: string })?.name)
          : undefined,
    };
    seen.push(entry);
    res.on("close", () => {
      if (!res.writableFinished) entry.abortedAt = Date.now();
    });
    const { id, method, params = {} } = message;
    switch (method) {
      case "initialize":
        reply(
          res,
          200,
          rpcResult(id, {
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "fake-duenoted", version: "0" },
          }),
        );
        return;
      case "notifications/initialized":
        if (!hang.initialized) reply(res, 202);
        return;
      case "tools/list":
        reply(
          res,
          200,
          params.cursor === "page-2"
            ? rpcResult(id, { tools: tools.p2 })
            : rpcResult(id, { tools: tools.p1, nextCursor: "page-2" }),
        );
        return;
      case "tools/call":
        handleCall(id, params, res);
        return;
      case "ping":
        reply(res, 200, rpcError(id, -32601, "Method not found"));
        return;
      default:
        // Unknown notifications get an error body with HTTP 200, not 202.
        reply(res, 200, rpcError(id ?? null, -32601, "Method not found"));
    }
  });
}

export async function startFake(): Promise<Fake> {
  const seen: Seen[] = [];
  const hang = { initialized: false };
  const tools = defaultTools();
  const server: Server = createServer((req, res) =>
    handle(req, res, seen, hang, tools),
  );
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/api/mcp`,
    tools,
    seen,
    hang,
    count: (rpc) => seen.filter((s) => s.rpc === rpc).length,
    call: (tool) => seen.findLast((s) => s.tool === tool),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
