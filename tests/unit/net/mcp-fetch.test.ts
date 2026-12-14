import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:dns", () => ({ lookup: vi.fn() }));

import {
  createMcpFetch,
  McpError,
  MCP_MAX_RESPONSE_BYTES,
  type McpErrorCode,
  type McpFetchOptions,
  type McpFetchState,
  type McpOperation,
} from "@/lib/net/mcp-fetch";

const ENDPOINT = new URL("https://mcp-host.example.com/secret-path/api/mcp");
const TOKEN = "tok-s3cret-value";

let fetchMock: ReturnType<typeof vi.fn>;
let state: McpFetchState;
let op: McpOperation;

function make(overrides: Partial<McpFetchOptions> = {}) {
  op = { failure: undefined, controller: new AbortController() };
  state = { current: op };
  return createMcpFetch({
    origin: ENDPOINT,
    token: TOKEN,
    allowInsecureTls: false,
    timeoutMs: 5_000,
    state,
    ...overrides,
  });
}

function sent(call = 0) {
  return fetchMock.mock.calls[call][1] as RequestInit & {
    headers: Record<string, string>;
  };
}

async function errorOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(McpError);
  return error as McpError;
}

function post(mcpFetch: ReturnType<typeof make>, init: RequestInit = {}) {
  return mcpFetch(ENDPOINT, { method: "POST", body: "{}", ...init });
}

/** A fetch that never answers and rejects like undici when its signal fires. */
function hangUntilAborted(_url: unknown, init: RequestInit) {
  return new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener("abort", () =>
      reject(init.signal?.reason ?? new Error("aborted")),
    );
  });
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createMcpFetch", () => {
  it("answers GET with 405 without touching the network", async () => {
    const response = await make()(ENDPOINT, { method: "GET" });
    expect(response.status).toBe(405);
    expect(fetchMock).not.toHaveBeenCalled();
    const implicit = await make()(ENDPOINT);
    expect(implicit.status).toBe(405);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the token as a Bearer Authorization header by default", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    await post(make(), { headers: { "Content-Type": "application/json" } });
    const headers = sent().headers;
    expect(headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(headers["content-type"]).toBe("application/json");
    expect(sent().body).toBe("{}");
  });

  it("sends the token in the custom header when one is set", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    await post(make({ headerName: "x-api-key" }), {
      headers: new Headers({ Authorization: "Bearer other" }),
    });
    const headers = sent().headers;
    expect(headers["x-api-key"]).toBe(TOKEN);
    expect(headers.authorization).toBe("Bearer other");
  });

  // AC-AGT-015: /api/mcp lists no token-only tool to a request carrying this
  // header, so it has to be on every call and nothing may replace it.
  it("marks every call with the loopback header after the credential", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    await post(make());
    expect(sent().headers["x-inspoter-mcp-client"]).toBe("1");
  });

  it("sets the marker even when the SDK passed its own", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    await post(make(), {
      headers: new Headers({ "X-Inspoter-MCP-Client": "" }),
    });
    expect(sent().headers["x-inspoter-mcp-client"]).toBe("1");
  });

  it("sets the marker next to a custom credential header", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    await post(make({ headerName: "x-api-key" }));
    expect(sent().headers["x-api-key"]).toBe(TOKEN);
    expect(sent().headers["x-inspoter-mcp-client"]).toBe("1");
  });

  it("takes headers given as tuples", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    await post(make(), { headers: [["Accept", "application/json"]] });
    expect(sent().headers.accept).toBe("application/json");
  });

  it("refuses a body that is not a string", async () => {
    const error = await errorOf(
      post(make(), { body: new Uint8Array([1, 2, 3]) }),
    );
    expect(error.code).toBe("MCP_PROTOCOL");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a request to another origin", async () => {
    const error = await errorOf(
      make()("https://elsewhere.example.com/", { method: "POST", body: "{}" }),
    );
    expect(error.code).toBe("MCP_PROTOCOL");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["same origin", "/moved"],
    ["another origin", "https://elsewhere.example.com/mcp"],
  ])("treats a redirect to %s as a protocol error", async (_name, location) => {
    fetchMock.mockResolvedValue(
      new Response(null, { status: 307, headers: { location } }),
    );
    const error = await errorOf(post(make()));
    expect(error.code).toBe("MCP_PROTOCOL");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(op.failure).toBe("MCP_PROTOCOL");
  });

  it("refuses a declared content-length over the cap", async () => {
    fetchMock.mockResolvedValue(
      new Response("{}", {
        status: 200,
        headers: { "content-length": String(MCP_MAX_RESPONSE_BYTES + 1) },
      }),
    );
    const error = await errorOf(post(make()));
    expect(error.code).toBe("MCP_TOO_LARGE");
    expect(op.failure).toBe("MCP_TOO_LARGE");
  });

  it("errors a streamed body that passes the cap when it is read", async () => {
    const chunk = new Uint8Array(MCP_MAX_RESPONSE_BYTES / 2);
    let sentChunks = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sentChunks++ < 3) controller.enqueue(chunk);
        else controller.close();
      },
    });
    fetchMock.mockResolvedValue(new Response(body, { status: 200 }));
    const response = await post(make());
    const error = await errorOf(response.arrayBuffer());
    expect(error.code).toBe("MCP_TOO_LARGE");
    expect(op.failure).toBe("MCP_TOO_LARGE");
  });

  it("passes a body at exactly the cap", async () => {
    fetchMock.mockResolvedValue(
      new Response("x".repeat(MCP_MAX_RESPONSE_BYTES), { status: 200 }),
    );
    const response = await post(make());
    expect((await response.arrayBuffer()).byteLength).toBe(
      MCP_MAX_RESPONSE_BYTES,
    );
  });

  it("rebuilds 202 and 204 responses, keeping status and headers", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(null, { status: 202, headers: { "x-a": "1" } }),
    );
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const accepted = await post(make());
    expect(accepted.status).toBe(202);
    expect(accepted.headers.get("x-a")).toBe("1");
    expect(await accepted.text()).toBe("");
    const empty = await post(make());
    expect(empty.status).toBe(204);
    expect(empty.body).toBeNull();
  });

  it("returns an upstream 401 and records the auth failure", async () => {
    fetchMock.mockResolvedValue(new Response("nope", { status: 401 }));
    const response = await post(make());
    expect(response.status).toBe(401);
    expect(op.failure).toBe("MCP_AUTH_FAILED");
  });

  it("reports an abort of the transport signal as MCP_ABORTED", async () => {
    fetchMock.mockImplementation(hangUntilAborted);
    const controller = new AbortController();
    const pending = errorOf(post(make(), { signal: controller.signal }));
    controller.abort();
    expect((await pending).code).toBe("MCP_ABORTED");
    expect(op.failure).toBe("MCP_ABORTED");
  });

  it("aborts a request when its operation ends, as MCP_ABORTED", async () => {
    // The path a caller abort or a timed-out call really takes: the SDK does
    // not abort the fetch itself, the client aborts the operation.
    fetchMock.mockImplementation(hangUntilAborted);
    const pending = errorOf(post(make()));
    op.controller.abort();
    expect((await pending).code).toBe("MCP_ABORTED");
  });

  it("binds a notification to no operation", async () => {
    fetchMock.mockImplementation(hangUntilAborted);
    const mcpFetch = make({ timeoutMs: 40 });
    const pending = errorOf(
      post(mcpFetch, {
        body: '{"jsonrpc":"2.0","method":"notifications/cancelled"}',
      }),
    );
    op.controller.abort();
    expect((await pending).code).toBe("MCP_TIMEOUT");
    expect(op.failure).toBeUndefined();
  });

  it("records a request started under B into B, not the earlier operation", async () => {
    fetchMock.mockResolvedValue(new Response("nope", { status: 401 }));
    const mcpFetch = make();
    const first = op;
    state.current = { failure: undefined, controller: new AbortController() };
    await post(mcpFetch);
    expect(first.failure).toBeUndefined();
    expect(state.current.failure).toBe("MCP_AUTH_FAILED");
  });

  it("keeps a late body failure in the operation whose request it was", async () => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const body = new ReadableStream<Uint8Array>({
      async pull() {
        await released;
        throw new TypeError("terminated");
      },
    });
    fetchMock.mockResolvedValue(new Response(body, { status: 200 }));
    const mcpFetch = make();
    const a = op;
    const response = await post(mcpFetch);
    const b: McpOperation = {
      failure: undefined,
      controller: new AbortController(),
    };
    state.current = b;
    const reading = errorOf(response.arrayBuffer());
    release();
    expect((await reading).code).toBe("MCP_UNREACHABLE");
    expect(a.failure).toBe("MCP_UNREACHABLE");
    expect(b.failure).toBeUndefined();
  });

  it("turns an unusable header value into a fixed-text McpError", async () => {
    const error = await errorOf(post(make({ token: `bad\r\n${TOKEN}` })));
    expect(error.code).toBe("MCP_PROTOCOL");
    expect(error.message).not.toContain(TOKEN);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("turns an invalid URL into a fixed-text McpError", async () => {
    const error = await errorOf(
      make()("not a url with secret", { method: "POST", body: "{}" }),
    );
    expect(error.code).toBe("MCP_PROTOCOL");
    expect(error.message).not.toContain("secret");
  });

  it("reports an elapsed timeout as MCP_TIMEOUT", async () => {
    fetchMock.mockImplementation(hangUntilAborted);
    const error = await errorOf(post(make({ timeoutMs: 30 })));
    expect(error.code).toBe("MCP_TIMEOUT");
  });

  it("reports a refused connection as MCP_UNREACHABLE", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    expect((await errorOf(post(make()))).code).toBe("MCP_UNREACHABLE");
  });

  it("keeps the URL, host and token out of every error message", async () => {
    const codes = new Set<McpErrorCode>();
    const cases: Array<() => Promise<unknown>> = [
      async () => {
        fetchMock.mockRejectedValue(new TypeError("fetch failed"));
        return post(make());
      },
      async () => {
        fetchMock.mockResolvedValue(
          new Response(null, {
            status: 302,
            headers: { location: "https://mcp-host.example.com/secret-path" },
          }),
        );
        return post(make());
      },
      async () => {
        fetchMock.mockImplementation(hangUntilAborted);
        return post(make({ timeoutMs: 20 }));
      },
      async () => post(make(), { body: 5 as unknown as string }),
    ];
    for (const run of cases) {
      const error = await errorOf(run());
      codes.add(error.code);
      for (const secret of [TOKEN, "mcp-host", "secret-path", "https://"]) {
        expect(error.message).not.toContain(secret);
      }
    }
    expect(codes.size).toBeGreaterThanOrEqual(3);
  });
});
