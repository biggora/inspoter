import { describe, expect, it } from "vitest";
import {
  AGENT_ONLY_SCOPES,
  AGENT_SCOPES,
  isAgentScope,
  parseAgentScopes,
} from "@/lib/agents/scopes";
import { MCP_SCOPES, parseScopes } from "@/lib/mcp/scopes";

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
