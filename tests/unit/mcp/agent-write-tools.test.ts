import { beforeEach, describe, expect, it, vi } from "vitest";

// FR-AGT-007 / AC-AGT-017, 018: the two write tools take only the token schemas'
// keys, hand the service exactly what the schema parsed, and turn the service's
// refusals into tool errors the model can act on. The service is mocked: its
// rules are covered by delegation.test.ts and the integration suite.

const service = vi.hoisted(() => ({
  createAgentAsToken: vi.fn(),
  updateAgentAsToken: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/config/env", () => ({
  env: { LIST_PAGE_SIZE: 50, MAIL_SEND_RATE_LIMIT: 10 },
}));
vi.mock("@/lib/services/agent-config-token", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/services/agent-config-token")
  >()),
  ...service,
}));

import { TOKEN_ONLY_TOOLS } from "@/lib/mcp/tools/agent-config";
import type { TokenToolContext } from "@/lib/mcp/tool";
import {
  AgentChangedError,
  AgentDelegationError,
  TokenAgentLimitError,
} from "@/lib/services/agent-config-token";
import { AgentNameConflictError } from "@/lib/services/agents";
import { mapAgentConfigError } from "@/app/api/v1/agents/errors";

const ctx: TokenToolContext = {
  workspaceId: "ws-1",
  scopes: ["agents:read", "agents:write", "logs:read"],
  tokenId: "tok-1",
  tokenName: "config",
};

function tool(name: string) {
  const found = TOKEN_ONLY_TOOLS.find((entry) => entry.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
}

async function call(name: string, args: Record<string, unknown>) {
  const result = await tool(name).invoke(args, ctx);
  return {
    isError: result.isError === true,
    text: (result.content[0] as { text: string }).text,
  };
}

beforeEach(() => {
  service.createAgentAsToken.mockReset();
  service.updateAgentAsToken.mockReset();
});

describe("the write tools' definitions", () => {
  it.each(["agent_create", "agent_update"])(
    "%s needs agents:write and is not read-only",
    (name) => {
      expect(tool(name).scope).toBe("agents:write");
      expect(tool(name).readOnly).toBe(false);
    },
  );

  it("say what is and is not writable", () => {
    for (const name of ["agent_create", "agent_update"]) {
      const text = tool(name).description;
      expect(text).toContain("dashboard-only");
      expect(text).toContain("reportOnCompletion");
    }
    expect(tool("agent_update").description).toContain("AGENT_CHANGED");
  });

  it("take exactly the schema keys, plus agentId on update", () => {
    expect(Object.keys(tool("agent_create").inputSchema.shape).sort()).toEqual([
      "description",
      "instructions",
      "maxSteps",
      "maxTokens",
      "name",
      "scopes",
      "timeoutSeconds",
    ]);
    expect(Object.keys(tool("agent_update").inputSchema.shape).sort()).toEqual([
      "agentId",
      "description",
      "instructions",
      "isActive",
      "maxSteps",
      "maxTokens",
      "name",
      "scopes",
      "timeoutSeconds",
    ]);
  });
});

describe("strict input at the tool", () => {
  const BASE = { name: "Night watch", instructions: "Summarize." };

  it.each([
    ["reportOnCompletion", true],
    ["appConnectionIds", ["a"]],
    ["mcpServerIds", ["s"]],
    ["isActive", false],
    ["acknowledgeTokenEdit", true],
    ["tokenPromptEditPending", false],
    ["systemKey", "x"],
  ])("agent_create refuses %s", (key, value) => {
    expect(
      tool("agent_create").inputSchema.safeParse({ ...BASE, [key]: value })
        .success,
    ).toBe(false);
  });

  it.each([
    ["reportOnCompletion", true],
    ["appConnectionIds", ["a"]],
    ["mcpServerIds", ["s"]],
    ["isActive", true],
    ["expectedTokenPromptEditAt", "2026-01-01T00:00:00Z"],
    ["tokenPromptEditAt", "2026-01-01T00:00:00Z"],
  ])("agent_update refuses %s", (key, value) => {
    expect(
      tool("agent_update").inputSchema.safeParse({
        agentId: "a1",
        name: "x",
        [key]: value,
      }).success,
    ).toBe(false);
  });

  it.each(["agents:read", "agents:write", "apps:read", "management:read"])(
    "both refuse the scope %s",
    (scope) => {
      expect(
        tool("agent_create").inputSchema.safeParse({
          ...BASE,
          scopes: [scope],
        }).success,
      ).toBe(false);
      expect(
        tool("agent_update").inputSchema.safeParse({
          agentId: "a1",
          scopes: [scope],
        }).success,
      ).toBe(false);
    },
  );

  it("never reaches the service with a refused body", async () => {
    const result = await call("agent_update", { agentId: "a1" });

    expect(result.isError).toBe(true);
    expect(result.text).toContain("Invalid arguments");
    expect(service.updateAgentAsToken).not.toHaveBeenCalled();
  });
});

describe("agent_create and agent_update call the shared service", () => {
  it("passes the token context, the parsed body and the surface", async () => {
    service.createAgentAsToken.mockResolvedValue({ id: "a1" });
    const body = { name: "Night watch", instructions: "Summarize." };

    const result = await call("agent_create", body);

    expect(result.isError).toBe(false);
    expect(service.createAgentAsToken).toHaveBeenCalledWith(ctx, body, "mcp");
  });

  it("splits agentId off the patch", async () => {
    service.updateAgentAsToken.mockResolvedValue({ id: "a1" });

    await call("agent_update", { agentId: "a1", isActive: false });

    expect(service.updateAgentAsToken).toHaveBeenCalledWith(
      ctx,
      "a1",
      { isActive: false },
      "mcp",
    );
  });

  it.each([
    [
      new AgentDelegationError("AGENT_EXCEEDS_TOKEN", ["mail:write"]),
      "AGENT_EXCEEDS_TOKEN: this token does not hold mail:write",
    ],
    [new AgentDelegationError("AGENT_SCHEDULED", []), "AGENT_SCHEDULED:"],
    [new AgentDelegationError("AGENT_PROTECTED", []), "AGENT_PROTECTED:"],
    [new AgentChangedError(), "AGENT_CHANGED:"],
    [new TokenAgentLimitError(), "TOKEN_AGENT_LIMIT_REACHED:"],
    [new AgentNameConflictError(), "already exists"],
  ])("answers a refusal as a tool error (%s)", async (error, text) => {
    service.updateAgentAsToken.mockRejectedValue(error);

    const result = await call("agent_update", { agentId: "a1", name: "x" });

    expect(result.isError).toBe(true);
    expect(result.text).toContain(text);
    expect(result.text).not.toContain("failed unexpectedly");
  });
});

describe("REST error mapping", () => {
  async function status(error: unknown) {
    const response = mapAgentConfigError(error);
    return { status: response.status, body: await response.json() };
  }

  it.each([
    ["AGENTS_READ_REQUIRED", 403],
    ["AGENTS_WRITE_REQUIRED", 403],
    ["AGENT_PROTECTED", 403],
    ["AGENT_EXCEEDS_TOKEN", 403],
    ["AGENT_SCHEDULED", 409],
    ["AGENT_TOKEN_EDIT_UNREVIEWED", 409],
  ] as const)("maps %s to %i", async (reason, code) => {
    const result = await status(new AgentDelegationError(reason, ["x:y"]));

    expect(result.status).toBe(code);
    expect(result.body.error.code).toBe(reason);
  });

  it("maps the retryable change and the caps to 409", async () => {
    expect((await status(new AgentChangedError())).body.error.code).toBe(
      "AGENT_CHANGED",
    );
    expect((await status(new AgentChangedError())).status).toBe(409);
    expect((await status(new TokenAgentLimitError())).status).toBe(409);
    expect((await status(new AgentNameConflictError())).status).toBe(409);
  });

  it("rethrows what it does not know", () => {
    expect(() => mapAgentConfigError(new Error("boom"))).toThrow("boom");
  });
});
