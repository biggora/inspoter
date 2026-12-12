import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  openMcpClient,
  type McpClient,
  type McpClientOptions,
} from "@/lib/net/mcp-client";
import { McpError } from "@/lib/net/mcp-fetch";

// A contract test against a server written by hand to behave like DueNoted's
// MCP route (plan §7.4), over real loopback sockets. It deliberately does not
// use the SDK's own server: that would only show the SDK talking to itself.
//
//   - POST only, with a JSON body; GET is 405; a batch is 400;
//   - application/json answers, never SSE; no Mcp-Session-Id;
//   - `ping` is a JSON-RPC -32601; an unknown notification is HTTP 200 with a
//     JSON-RPC error body (not 202); `notifications/initialized` is 202;
//   - Authorization: Bearer <token>, else 401.

const TOKEN = "good-token";
const ONE_MIB = 1_048_576;

interface Seen {
  http: string;
  rpc?: string;
  /** The tool a tools/call named. */
  tool?: string;
  /** When the client closed the connection before the server had answered. */
  abortedAt?: number;
}

interface Fake {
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
const MARKER = "SECRET-MARKER-123";

const TOOLS = {
  p1: [
    {
      name: "echo",
      description: "Echoes text",
      inputSchema: { type: "object", properties: { text: { type: "string" } } },
      annotations: { readOnlyHint: true },
    },
    { name: "slow", inputSchema: { type: "object" } },
  ],
  p2: [{ name: "huge", inputSchema: { type: "object" } }],
};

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
            ? rpcResult(id, { tools: TOOLS.p2 })
            : rpcResult(id, { tools: TOOLS.p1, nextCursor: "page-2" }),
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

async function startFake(): Promise<Fake> {
  const seen: Seen[] = [];
  const hang = { initialized: false };
  const server: Server = createServer((req, res) =>
    handle(req, res, seen, hang),
  );
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/api/mcp`,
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

let fake: Fake;
const opened: McpClient[] = [];
const rejections: unknown[] = [];
const logs: string[] = [];
const logged = () => logs.join("\n");
const spies: Array<{ mockRestore(): void }> = [];

async function waitFor(condition: () => boolean, ms: number) {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
const onRejection = (reason: unknown) => rejections.push(reason);

async function open(overrides: Partial<McpClientOptions> = {}) {
  const client = await openMcpClient({
    url: fake.url,
    token: TOKEN,
    allowInsecureTls: false,
    ...overrides,
  });
  opened.push(client);
  return client;
}

async function errorOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(McpError);
  return error as McpError;
}

beforeEach(async () => {
  rejections.length = 0;
  logs.length = 0;
  for (const method of ["error", "warn", "log"] as const) {
    spies.push(
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logs.push(args.map(String).join(" "));
      }),
    );
  }
  process.on("unhandledRejection", onRejection);
  fake = await startFake();
});

afterEach(async () => {
  await Promise.all(opened.splice(0).map((client) => client.close()));
  await fake.close();
  process.off("unhandledRejection", onRejection);
  for (const spy of spies.splice(0)) spy.mockRestore();
});

describe("MCP client against a DueNoted-like server", () => {
  it("connects, lists tools across both pages and calls a tool", async () => {
    const client = await open();

    const tools = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(["echo", "slow", "huge"]);
    expect(tools[0]).toMatchObject({
      description: "Echoes text",
      annotations: { readOnlyHint: true },
    });

    const result = await client.callTool("echo", { text: "hi" });
    expect(result.isError).toBeFalsy();
    expect(result.content).toEqual([{ type: "text", text: "echo: hi" }]);

    // The adapter answers GET itself, and the client never pings.
    expect(fake.seen.some((s) => s.http === "GET")).toBe(false);
    expect(fake.count("ping")).toBe(0);
    expect(fake.count("initialize")).toBe(1);
    expect(fake.count("tools/list")).toBe(2);
    expect(fake.count("tools/call")).toBe(1);
  });

  it("maps a bad token to MCP_AUTH_FAILED after one request", async () => {
    const error = await errorOf(open({ token: "bad-token" }));
    expect(error.code).toBe("MCP_AUTH_FAILED");
    expect(fake.seen).toHaveLength(1);
  });

  it("maps a result over 1 MiB to MCP_TOO_LARGE", async () => {
    const client = await open();
    const error = await errorOf(client.callTool("huge", {}));
    expect(error.code).toBe("MCP_TOO_LARGE");
  });

  it("maps an unanswered call to MCP_TIMEOUT, sent exactly once", async () => {
    const client = await open({ timeoutMs: 300 });
    const started = Date.now();
    const error = await errorOf(client.callTool("slow", {}));
    expect(error.code).toBe("MCP_TIMEOUT");
    expect(fake.count("tools/call")).toBe(1);

    // The SDK does not close the abandoned request; the client does, promptly
    // (well under the 15 s network backstop), and the SDK's cancellation
    // notice still reaches the server and gets its 200 + JSON-RPC error.
    await waitFor(() => fake.call("slow")?.abortedAt !== undefined, 1_500);
    expect(fake.call("slow")!.abortedAt! - started).toBeLessThan(1_500);
    await waitFor(() => fake.count("notifications/cancelled") === 1, 1_500);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(rejections).toEqual([]);
    expect(fake.count("tools/call")).toBe(1);
  });

  it("reports a JSON-RPC error after a timed-out call as MCP_PROTOCOL", async () => {
    const client = await open({ timeoutMs: 300 });
    expect((await errorOf(client.callTool("slow", {}))).code).toBe(
      "MCP_TIMEOUT",
    );
    // A plain JSON-RPC error is a protocol error, not the earlier timeout.
    const error = await errorOf(client.callTool("rpcerror", {}));
    expect(error.code).toBe("MCP_PROTOCOL");
    expect(error.message).not.toContain(MARKER);
  });

  it("does not let an abandoned call's late answer mislabel the next", async () => {
    const client = await open({ timeoutMs: 1_000 });
    expect((await errorOf(client.callTool("lateslow", {}))).code).toBe(
      "MCP_TIMEOUT",
    );
    // The next call is in flight when the first one's >1 MiB answer would
    // have arrived (1.3 s after it was sent), and ends with a JSON-RPC error.
    const second = await errorOf(client.callTool("delayed", {}));
    expect(second.code).toBe("MCP_PROTOCOL");
  });

  it("maps a caller abort to MCP_ABORTED and closes the socket", async () => {
    const client = await open({ timeoutMs: 5_000 });
    const controller = new AbortController();
    const pending = errorOf(
      client.callTool("slow", {}, { signal: controller.signal }),
    );
    setTimeout(() => controller.abort(), 100);
    expect((await pending).code).toBe("MCP_ABORTED");
    expect(fake.count("tools/call")).toBe(1);
    await waitFor(() => fake.call("slow")?.abortedAt !== undefined, 1_000);
    await waitFor(() => fake.count("notifications/cancelled") === 1, 1_000);
  });

  it("maps a call in flight when close() runs to MCP_ABORTED", async () => {
    const client = await open({ timeoutMs: 5_000 });
    const pending = errorOf(client.callTool("slow", {}));
    setTimeout(() => void client.close(), 100);
    expect((await pending).code).toBe("MCP_ABORTED");
  });

  it("gives the whole handshake one deadline", async () => {
    fake.hang.initialized = true;
    const started = Date.now();
    const error = await errorOf(open({ initTimeoutMs: 300 }));
    expect(error.code).toBe("MCP_TIMEOUT");
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it("returns a tool result flagged isError instead of throwing", async () => {
    const client = await open();
    const result = await client.callTool("echo", { text: "x", fail: true });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: "echo: x" }]);
  });

  it("maps a 5xx with a JSON-RPC body to MCP_PROTOCOL, quoting nothing", async () => {
    const client = await open();
    const error = await errorOf(client.callTool("boom", {}));
    expect(error.code).toBe("MCP_PROTOCOL");
    expect(error.message).not.toContain(MARKER);
    expect(logged()).not.toContain(MARKER);
  });

  it("maps an SSE answer over 1 MiB to MCP_TOO_LARGE", async () => {
    const client = await open({ timeoutMs: 700 });
    const error = await errorOf(client.callTool("sse", {}));
    expect(error.code).toBe("MCP_TOO_LARGE");
  });

  it("closes twice without error and refuses calls afterwards", async () => {
    const client = await open();
    await client.close();
    await expect(client.close()).resolves.toBeUndefined();
    await errorOf(client.callTool("echo", {}));
  });

  it("keeps the URL, the token and server text out of every error", async () => {
    const secretToken = "SECRET-TOKEN-456";
    const errors: McpError[] = [];
    errors.push(await errorOf(open({ token: secretToken })));
    errors.push(await errorOf(open({ token: `bad\r\n${secretToken}` })));
    // Short timeouts only where the test is about one.
    const client = await open({ timeoutMs: 5_000 });
    const shortClient = await open({ timeoutMs: 200 });
    errors.push(await errorOf(client.callTool("huge", {})));
    errors.push(await errorOf(shortClient.callTool("slow", {})));
    errors.push(await errorOf(client.callTool("boom", {})));
    errors.push(await errorOf(client.callTool("rpcerror", {})));
    expect(errors.map((e) => e.code)).toEqual([
      "MCP_AUTH_FAILED",
      "MCP_PROTOCOL",
      "MCP_TOO_LARGE",
      "MCP_TIMEOUT",
      "MCP_PROTOCOL",
      "MCP_PROTOCOL",
    ]);
    const port = new URL(fake.url).port;
    for (const error of errors) {
      for (const secret of [
        fake.url,
        "127.0.0.1",
        port,
        "api/mcp",
        secretToken,
        MARKER,
      ]) {
        expect(error.message).not.toContain(secret);
      }
    }
    expect(logged()).not.toContain(MARKER);
    expect(logged()).not.toContain(secretToken);
  });
});
