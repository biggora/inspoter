import { describe, expect, it, vi } from "vitest";

// The tool modules reach the service layer, which builds the Prisma client and
// reads env at import time; only the catalogue is exercised here.
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/config/env", () => ({
  env: {
    LIST_PAGE_SIZE: 50,
    MAIL_SEND_RATE_LIMIT: 10,
    AGENT_TOOL_RESULT_MAX_CHARS: 40,
  },
}));
import {
  AGENT_ONLY_SCOPES,
  AGENT_SCOPES,
  isAgentScope,
  parseAgentScopes,
} from "@/lib/agents/scopes";
import { MCP_SCOPES, parseScopes, TOKEN_ONLY_SCOPES } from "@/lib/mcp/scopes";
import { ALL_TOOLS } from "@/lib/mcp/server";
import { TOKEN_ONLY_TOOLS } from "@/lib/mcp/tools/agent-config";
import { buildAgentToolset } from "@/lib/agents/tools";
import { agentCreateSchema, agentUpdateSchema } from "@/lib/validation/agents";

// FR-AGT-004: the app tools are gated by agent-only scopes. They must never
// become MCP scopes, which are bearer-token permissions of the public protocol.
describe("apps:* agent scopes", () => {
  it.each(["apps:read", "apps:write"])("%s is agent-only", (scope) => {
    expect(AGENT_ONLY_SCOPES).toContain(scope);
    expect(AGENT_SCOPES).toContain(scope);
    expect(isAgentScope(scope)).toBe(true);
    expect(MCP_SCOPES as readonly string[]).not.toContain(scope);
  });

  it("is kept by the agent parser and dropped by the MCP parser", () => {
    const input = ["logs:read", "apps:read", "apps:write"];
    expect(parseAgentScopes(input)).toEqual(input);
    expect(parseScopes(input)).toEqual(["logs:read"]);
  });
});

// FR-AGT-007 / AC-AGT-015: the assistant-configuration scopes belong to an API
// token only. An agent holding one could widen its own grants after a prompt
// injection, so none may be savable on an agent, survive into a run's
// snapshot, or select a tool.
// Both names are pinned literally, not read from TOKEN_ONLY_SCOPES: a constant
// must not be the only thing that says they are token-only, and an agent must
// never be able to hold agents:write.
const TOKEN_ONLY_NAMES = ["agents:read", "agents:write"] as const;

describe("token-only scopes", () => {
  it.each(TOKEN_ONLY_NAMES)("%s is not an agent scope", (scope) => {
    expect(AGENT_SCOPES as readonly string[]).not.toContain(scope);
    expect(AGENT_ONLY_SCOPES as readonly string[]).not.toContain(scope);
    expect(MCP_SCOPES as readonly string[]).not.toContain(scope);
    expect(isAgentScope(scope)).toBe(false);
  });

  it("is dropped by both the agent parser and the MCP parser", () => {
    const input = ["logs:read", ...TOKEN_ONLY_NAMES];
    expect(parseAgentScopes(input)).toEqual(["logs:read"]);
    expect(parseScopes(input)).toEqual(["logs:read"]);
  });

  it.each(TOKEN_ONLY_NAMES)(
    "is refused when saved on an agent (%s)",
    (scope) => {
      const create = agentCreateSchema.safeParse({
        name: "Sneaky",
        instructions: "Do things.",
        scopes: [scope],
      });
      const update = agentUpdateSchema.safeParse({ scopes: [scope] });
      expect(create.success).toBe(false);
      expect(update.success).toBe(false);
    },
  );

  it("gives an agent holding every scope none of the token-only tools", () => {
    const names = buildAgentToolset(AGENT_SCOPES).map((tool) => tool.name);
    for (const tool of TOKEN_ONLY_TOOLS) {
      expect(names).not.toContain(tool.name);
      expect(ALL_TOOLS.map((entry) => entry.name)).not.toContain(tool.name);
    }
  });

  it("lists exactly these two as token-only", () => {
    expect([...TOKEN_ONLY_SCOPES]).toEqual([...TOKEN_ONLY_NAMES]);
  });

  it("selects no tool even if a token-only scope reached the toolset", () => {
    // A scope smuggled past the parsers (a cast stands in for a bug) still
    // selects nothing: the agent catalogue has no tool that asks for it.
    expect(buildAgentToolset([...TOKEN_ONLY_SCOPES] as never)).toEqual([]);
  });
});
