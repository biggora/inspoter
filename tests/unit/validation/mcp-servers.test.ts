import { describe, expect, it } from "vitest";
import {
  createMcpServerSchema,
  isValidMcpUrl,
  setMcpToolsSchema,
  updateMcpServerSchema,
} from "@/lib/validation/mcp-servers";

const valid = {
  label: "DueNoted",
  prefix: "dn",
  url: "https://notes.example.com/api/mcp",
  token: "tok_123",
};

function messagesFor(
  input: unknown,
  schema:
    | typeof createMcpServerSchema
    | typeof updateMcpServerSchema = createMcpServerSchema,
) {
  const result = schema.safeParse(input);
  return result.success
    ? []
    : result.error.issues.map((issue) => issue.path.join("."));
}

describe("createMcpServerSchema", () => {
  it("accepts a minimal server and defaults TLS verification on", () => {
    const parsed = createMcpServerSchema.parse(valid);
    expect(parsed.allowInsecureTls).toBe(false);
    expect(parsed.headerName).toBeUndefined();
  });

  it("rejects a label that is empty or too long", () => {
    expect(messagesFor({ ...valid, label: "  " })).toContain("label");
    expect(messagesFor({ ...valid, label: "x".repeat(81) })).toContain("label");
    expect(messagesFor({ ...valid, label: "x".repeat(80) })).toEqual([]);
  });

  it.each(["A", "a", "1ab", "a_b", "abcdefghijklm", "Ab"])(
    "rejects prefix %s",
    (prefix) => {
      expect(messagesFor({ ...valid, prefix })).toContain("prefix");
    },
  );

  it.each([
    "ftp://host/mcp",
    "host/mcp",
    "https://user:pw@host/mcp",
    "https://user@host/mcp",
    "https://host/mcp#frag",
    "https://host/mcp#",
    "",
    `https://host/${"a".repeat(2048)}`,
  ])("rejects url %s", (url) => {
    expect(messagesFor({ ...valid, url })).toContain("url");
  });

  it("accepts http, a port, a path and a query", () => {
    expect(isValidMcpUrl("http://127.0.0.1:3000/api/mcp?x=1")).toBe(true);
  });

  it.each([
    "a\nb",
    "a\rb",
    "a\u0000b",
    "a\tb",
    "a\u007fb",
    "a b",
    " tok",
    "tök",
  ])("rejects a token with a control character (%j)", (token) => {
    expect(messagesFor({ ...valid, token })).toContain("token");
  });

  it("rejects an empty or oversized token and accepts 4096", () => {
    expect(messagesFor({ ...valid, token: "" })).toContain("token");
    expect(messagesFor({ ...valid, token: "t".repeat(4097) })).toContain(
      "token",
    );
    expect(messagesFor({ ...valid, token: "t".repeat(4096) })).toEqual([]);
  });

  it.each(["x-api-key", "X-Api-Key", "Api.Key_1", "x"])(
    "accepts header %s",
    (headerName) => {
      expect(messagesFor({ ...valid, headerName })).toEqual([]);
    },
  );

  it.each([
    "has space",
    "colon:",
    "new\nline",
    "ünï",
    "a".repeat(65),
    "content-type",
    "Content-Length",
    "ACCEPT",
    "host",
    "Connection",
    "transfer-encoding",
    "mcp-session-id",
    "MCP-Protocol-Version",
    "mcp-",
    "keep-alive",
    "Upgrade",
    "expect",
    "TE",
    "trailer",
    "proxy-connection",
    "Cookie",
    // The whole prefix is ours (the loopback marker lives under it).
    "x-inspoter-mcp-client",
    "X-Inspoter-Foo",
    "x-inspoter-",
  ])("rejects header %j", (headerName) => {
    expect(messagesFor({ ...valid, headerName })).toContain("headerName");
  });

  it("accepts every assistant access level and rejects others", () => {
    for (const agentAccess of ["NONE", "READ", "WRITE"]) {
      expect(messagesFor({ ...valid, agentAccess })).toEqual([]);
    }
    expect(messagesFor({ ...valid, agentAccess: "ADMIN" })).toContain(
      "agentAccess",
    );
  });
});

describe("updateMcpServerSchema", () => {
  it("accepts a partial patch and an empty headerName (clear)", () => {
    expect(updateMcpServerSchema.parse({})).toEqual({});
    expect(updateMcpServerSchema.parse({ headerName: "" })).toEqual({
      headerName: "",
    });
  });

  it("never accepts an empty token", () => {
    expect(messagesFor({ token: "" }, updateMcpServerSchema)).toContain(
      "token",
    );
  });

  it("applies the same url and prefix rules", () => {
    expect(
      messagesFor({ url: "https://u:p@h/mcp" }, updateMcpServerSchema),
    ).toContain("url");
    expect(messagesFor({ prefix: "X" }, updateMcpServerSchema)).toContain(
      "prefix",
    );
  });
});

describe("setMcpToolsSchema", () => {
  const tool = { name: "list", access: "READ", schemaHash: "abc" };

  it("accepts an empty and a normal list", () => {
    expect(setMcpToolsSchema.safeParse({ tools: [] }).success).toBe(true);
    expect(setMcpToolsSchema.safeParse({ tools: [tool] }).success).toBe(true);
  });

  it("rejects duplicates, a bad access level and a missing hash", () => {
    expect(setMcpToolsSchema.safeParse({ tools: [tool, tool] }).success).toBe(
      false,
    );
    expect(
      setMcpToolsSchema.safeParse({ tools: [{ ...tool, access: "NONE" }] })
        .success,
    ).toBe(false);
    expect(
      setMcpToolsSchema.safeParse({ tools: [{ name: "list", access: "READ" }] })
        .success,
    ).toBe(false);
  });

  it("caps the list at 200", () => {
    const tools = Array.from({ length: 201 }, (_, i) => ({
      ...tool,
      name: `t${i}`,
    }));
    expect(setMcpToolsSchema.safeParse({ tools }).success).toBe(false);
  });
});
