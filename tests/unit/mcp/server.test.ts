import { describe, expect, it } from "vitest";
import { McpServer } from "@modelcontextprotocol/server";
import { MCP_SCOPES, TOKEN_SCOPES, type TokenScope } from "@/lib/mcp/scopes";
import {
  ALL_TOOLS,
  buildMcpServer,
  selectTokenOnlyTools,
  selectTools,
} from "@/lib/mcp/server";
import { TOKEN_ONLY_TOOLS } from "@/lib/mcp/tools/agent-config";
import type { McpToolContext, TokenToolContext } from "@/lib/mcp/tool";

// Registering a tool is where its zod schema is converted into the JSON Schema
// `tools/list` publishes, so a schema the SDK cannot express throws here rather
// than at the first call. Building the server with every scope is therefore a
// real assertion even though it looks like a smoke test: it is the only place
// outside the integration suite where all of the catalogue is converted.

const context = {
  workspaceId: "workspace-under-test",
  scopes: MCP_SCOPES,
  tokenId: "token-under-test",
  tokenName: "test token",
};
const open = { loopback: false };

// The names the SDK holds after registration (its registry is private API, so
// the test reads it through the one property it exposes).
function registeredNames(server: McpServer): string[] {
  const registry = (
    server as unknown as { _registeredTools: Record<string, unknown> }
  )._registeredTools;
  return Object.keys(registry).sort();
}

describe("MCP server construction", () => {
  it("converts the schema of every tool a full-scope token may see", () => {
    expect(selectTools(MCP_SCOPES)).toHaveLength(ALL_TOOLS.length);
    expect(() => buildMcpServer(context, open)).not.toThrow();
    expect(() =>
      buildMcpServer({ ...context, scopes: TOKEN_SCOPES }, open),
    ).not.toThrow();
  });

  it("builds an empty server for a token carrying no scope", () => {
    expect(selectTools([])).toEqual([]);
    expect(() =>
      buildMcpServer({ ...context, scopes: [] }, open),
    ).not.toThrow();
  });

  it("names every tool in the snake_case a client can call", () => {
    for (const tool of [...ALL_TOOLS, ...TOKEN_ONLY_TOOLS]) {
      expect(tool.name).toMatch(/^[a-z][a-z0-9_]*$/);
    }
  });
});

describe("token-only tools", () => {
  const withAgentsRead: TokenScope[] = ["agents:read"];

  it("registers the five configuration tools for agents:read", () => {
    const server = buildMcpServer({ ...context, scopes: withAgentsRead }, open);

    expect(registeredNames(server)).toEqual([
      "agent_get",
      "agents_list",
      "app_connections_list",
      "mcp_server_get",
      "mcp_servers_list",
    ]);
  });

  it("registers none for a token without agents:read", () => {
    const server = buildMcpServer(context, open);

    expect(registeredNames(server)).toEqual(
      ALL_TOOLS.map((tool) => tool.name).sort(),
    );
    expect(selectTokenOnlyTools(MCP_SCOPES, open)).toEqual([]);
  });

  it("registers none under the loopback marker, whatever the scopes", () => {
    const server = buildMcpServer(
      { ...context, scopes: TOKEN_SCOPES },
      { loopback: true },
    );

    expect(selectTokenOnlyTools(TOKEN_SCOPES, { loopback: true })).toEqual([]);
    expect(registeredNames(server)).toEqual(
      ALL_TOOLS.map((tool) => tool.name).sort(),
    );
  });

  it("keeps every token-only tool out of the agent catalogue", () => {
    const agentNames = new Set(ALL_TOOLS.map((tool) => tool.name));

    for (const tool of TOKEN_ONLY_TOOLS) {
      expect(agentNames.has(tool.name), tool.name).toBe(false);
    }
  });

  it("is a type error to put a token-only tool in ALL_TOOLS", () => {
    // @ts-expect-error TokenOnlyToolDefinition is not an McpToolDefinition:
    // its scope is not an MCP scope and its handler takes a TokenToolContext.
    const misplaced: readonly (typeof ALL_TOOLS)[number][] = TOKEN_ONLY_TOOLS;

    expect(misplaced).toBe(TOKEN_ONLY_TOOLS);
  });

  it("types the agent context with MCP scopes only", () => {
    const agentContext: McpToolContext = context;
    const tokenContext: TokenToolContext = {
      ...context,
      scopes: withAgentsRead,
    };

    // @ts-expect-error a token-only scope is not an McpScope
    const widened: McpToolContext["scopes"] = tokenContext.scopes;

    expect(agentContext.scopes).toBe(MCP_SCOPES);
    expect(widened).toEqual(["agents:read"]);
  });
});
