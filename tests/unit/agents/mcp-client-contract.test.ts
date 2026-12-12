import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  openMcpClient,
  type McpClient,
  type McpClientOptions,
} from "@/lib/net/mcp-client";
import { McpError } from "@/lib/net/mcp-fetch";
import {
  MARKER,
  startFake,
  TOKEN,
  type Fake,
} from "../../helpers/mcp-stub-server";

// A contract test against a server written by hand to behave like DueNoted's
// MCP route (plan §7.4), over real loopback sockets. It deliberately does not
// use the SDK's own server: that would only show the SDK talking to itself.
// The server lives in tests/helpers/mcp-stub-server.ts.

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
