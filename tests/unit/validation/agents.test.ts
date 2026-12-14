import { describe, expect, it } from "vitest";
import {
  agentScheduleCreateSchema,
  agentScheduleUpdateSchema,
  agentTokenReviewSchema,
  agentCreateSchema,
  agentTokenCreateSchema,
  agentTokenUpdateSchema,
  agentSkillsSetSchema,
  agentUpdateSchema,
  skillCreateSchema,
  AGENT_INSTRUCTIONS_MAX,
  AGENT_MAX_APP_CONNECTIONS,
  AGENT_MAX_SKILLS,
  SKILL_INSTRUCTIONS_MAX,
} from "@/lib/validation/agents";
import { MCP_SCOPES } from "@/lib/mcp/scopes";

// The agent form is the only place an operator hands out permissions, so the
// scope list is validated against MCP_SCOPES rather than accepted as free
// text: an unknown scope is rejected, not silently dropped, because storing
// fewer permissions than the operator ticked is the worse surprise.

describe("agentCreateSchema", () => {
  it("accepts a minimal agent", () => {
    const parsed = agentCreateSchema.safeParse({
      name: "Night watch",
      instructions: "Summarize what broke overnight.",
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts every known scope", () => {
    const parsed = agentCreateSchema.safeParse({
      name: "Everything",
      instructions: "Look at all of it.",
      scopes: [...MCP_SCOPES],
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects an unknown scope", () => {
    const parsed = agentCreateSchema.safeParse({
      name: "Sneaky",
      instructions: "Do things.",
      scopes: ["backup:write"],
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects a repeated scope", () => {
    const parsed = agentCreateSchema.safeParse({
      name: "Doubled",
      instructions: "Do things.",
      scopes: ["logs:read", "logs:read"],
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects unknown keys", () => {
    const parsed = agentCreateSchema.safeParse({
      name: "Extra",
      instructions: "Do things.",
      workspaceId: "somebody-elses-workspace",
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects instructions past the cap", () => {
    const parsed = agentCreateSchema.safeParse({
      name: "Verbose",
      instructions: "x".repeat(AGENT_INSTRUCTIONS_MAX + 1),
    });
    expect(parsed.success).toBe(false);
  });

  it.each([
    ["maxSteps", 0],
    ["maxSteps", 25],
    ["maxTokens", 999],
    ["maxTokens", 200_001],
    ["timeoutSeconds", 29],
    ["timeoutSeconds", 1_801],
  ])("rejects %s = %i", (field, value) => {
    const parsed = agentCreateSchema.safeParse({
      name: "Out of range",
      instructions: "Do things.",
      [field]: value,
    });
    expect(parsed.success).toBe(false);
  });
});

describe("agentUpdateSchema", () => {
  it("rejects an empty patch", () => {
    expect(agentUpdateSchema.safeParse({}).success).toBe(false);
  });

  it("accepts a scopes-only patch", () => {
    const parsed = agentUpdateSchema.safeParse({ scopes: ["kanban:read"] });
    expect(parsed.success).toBe(true);
  });

  it("accepts clearing every scope", () => {
    const parsed = agentUpdateSchema.safeParse({ scopes: [] });
    expect(parsed.success).toBe(true);
  });
});

describe("skillCreateSchema", () => {
  it("accepts a skill without a tool narrowing", () => {
    const parsed = skillCreateSchema.safeParse({
      name: "Incident triage",
      description: "How to read an alert storm.",
      instructions: "Group by service first.",
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects a tool name that is not snake_case", () => {
    const parsed = skillCreateSchema.safeParse({
      name: "Bad tools",
      description: "…",
      instructions: "…",
      toolNames: ["Logs Search"],
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects instructions past the cap", () => {
    const parsed = skillCreateSchema.safeParse({
      name: "Verbose",
      description: "…",
      instructions: "x".repeat(SKILL_INSTRUCTIONS_MAX + 1),
    });
    expect(parsed.success).toBe(false);
  });
});

describe("agentSkillsSetSchema", () => {
  it("accepts an empty list, which detaches everything", () => {
    expect(agentSkillsSetSchema.safeParse({ skillIds: [] }).success).toBe(true);
  });

  it("rejects the same skill twice", () => {
    const parsed = agentSkillsSetSchema.safeParse({
      skillIds: ["skill-1", "skill-1"],
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects more skills than an agent may carry", () => {
    const parsed = agentSkillsSetSchema.safeParse({
      skillIds: Array.from(
        { length: AGENT_MAX_SKILLS + 1 },
        (_, index) => `skill-${index}`,
      ),
    });
    expect(parsed.success).toBe(false);
  });
});

describe("appConnectionIds", () => {
  const base = { name: "Requests", instructions: "Look at the requests." };

  it("accepts apps:* scopes and a list of ids", () => {
    const parsed = agentCreateSchema.safeParse({
      ...base,
      scopes: ["apps:read", "apps:write"],
      appConnectionIds: ["c1", "c2"],
    });
    expect(parsed.success).toBe(true);
  });

  it("is optional, and an update may clear it with []", () => {
    expect(agentCreateSchema.safeParse(base).success).toBe(true);
    expect(agentUpdateSchema.safeParse({ appConnectionIds: [] }).success).toBe(
      true,
    );
  });

  it("rejects duplicate, empty and non-string ids", () => {
    for (const appConnectionIds of [["c1", "c1"], [""], [1]]) {
      expect(
        agentCreateSchema.safeParse({ ...base, appConnectionIds }).success,
      ).toBe(false);
    }
  });

  it("rejects more than the maximum", () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `c${i}`);
    expect(
      agentCreateSchema.safeParse({
        ...base,
        appConnectionIds: ids(AGENT_MAX_APP_CONNECTIONS),
      }).success,
    ).toBe(true);
    expect(
      agentUpdateSchema.safeParse({
        appConnectionIds: ids(AGENT_MAX_APP_CONNECTIONS + 1),
      }).success,
    ).toBe(false);
  });
});

// FR-AGT-007 / AC-AGT-017: what an API token holding agents:write may send.
// The key sets are pinned literally so a field added to the dashboard schemas
// does not reach a token unnoticed.
describe("token write schemas", () => {
  const FULL_CREATE = {
    name: "Night watch",
    description: "Reads the logs",
    instructions: "Summarize what broke overnight.",
    scopes: ["logs:read"],
    maxSteps: 8,
    maxTokens: 20_000,
    timeoutSeconds: 300,
  };

  it("pins the exact key sets", () => {
    expect(Object.keys(agentTokenCreateSchema.shape).sort()).toEqual([
      "description",
      "instructions",
      "maxSteps",
      "maxTokens",
      "name",
      "scopes",
      "timeoutSeconds",
    ]);
    expect(Object.keys(agentTokenUpdateSchema.shape).sort()).toEqual([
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

  it("accepts every allowed key on create and update", () => {
    expect(agentTokenCreateSchema.safeParse(FULL_CREATE).success).toBe(true);
    expect(
      agentTokenUpdateSchema.safeParse({ ...FULL_CREATE, isActive: false })
        .success,
    ).toBe(true);
  });

  it("requires name and instructions on create, an effective key on update", () => {
    expect(
      agentTokenCreateSchema.safeParse({ instructions: "x" }).success,
    ).toBe(false);
    expect(agentTokenCreateSchema.safeParse({ name: "x" }).success).toBe(false);
    expect(agentTokenUpdateSchema.safeParse({}).success).toBe(false);
    expect(agentTokenUpdateSchema.safeParse({ name: "Renamed" }).success).toBe(
      true,
    );
  });

  it("accepts a pause but refuses to resume", () => {
    expect(agentTokenUpdateSchema.safeParse({ isActive: false }).success).toBe(
      true,
    );
    expect(agentTokenUpdateSchema.safeParse({ isActive: true }).success).toBe(
      false,
    );
    expect(
      agentTokenCreateSchema.safeParse({ ...FULL_CREATE, isActive: false })
        .success,
    ).toBe(false);
  });

  it.each([
    "reportOnCompletion",
    "appConnectionIds",
    "mcpServerIds",
    "acknowledgeTokenEdit",
    "expectedTokenPromptEditAt",
    "tokenPromptEditAt",
    "tokenPromptEditTokenId",
    "tokenPromptEditPending",
    "systemKey",
    "workspaceId",
    "id",
  ])("rejects %s as an unknown key on both schemas", (key) => {
    const value = key === "reportOnCompletion" ? true : ["x"];
    expect(
      agentTokenCreateSchema.safeParse({ ...FULL_CREATE, [key]: value })
        .success,
    ).toBe(false);
    expect(agentTokenUpdateSchema.safeParse({ [key]: value }).success).toBe(
      false,
    );
  });

  it("limits scopes to MCP_SCOPES: no token-only, agent-only or unknown value", () => {
    for (const scope of [
      "agents:read",
      "agents:write",
      "apps:read",
      "management:write",
      "future:x",
    ]) {
      expect(
        agentTokenCreateSchema.safeParse({ ...FULL_CREATE, scopes: [scope] })
          .success,
        scope,
      ).toBe(false);
      expect(
        agentTokenUpdateSchema.safeParse({ scopes: [scope] }).success,
        scope,
      ).toBe(false);
    }
  });

  it("refuses duplicate scopes and a list longer than MCP_SCOPES", () => {
    expect(
      agentTokenUpdateSchema.safeParse({ scopes: ["logs:read", "logs:read"] })
        .success,
    ).toBe(false);
    expect(
      agentTokenUpdateSchema.safeParse({
        scopes: [...MCP_SCOPES, "logs:read"],
      }).success,
    ).toBe(false);
    expect(
      agentTokenUpdateSchema.safeParse({ scopes: [...MCP_SCOPES] }).success,
    ).toBe(true);
  });

  it("keeps the dashboard limits on the text and the ceilings", () => {
    expect(
      agentTokenCreateSchema.safeParse({
        ...FULL_CREATE,
        instructions: "x".repeat(AGENT_INSTRUCTIONS_MAX + 1),
      }).success,
    ).toBe(false);
    expect(agentTokenUpdateSchema.safeParse({ maxSteps: 25 }).success).toBe(
      false,
    );
    expect(agentTokenUpdateSchema.safeParse({ maxTokens: 999 }).success).toBe(
      false,
    );
    expect(
      agentTokenUpdateSchema.safeParse({ timeoutSeconds: 29 }).success,
    ).toBe(false);
  });
});

// FR-AGT-007 / AC-AGT-019: the operator's acknowledgement of a token edit. It
// exists only in the dashboard schemas, always with the edit date it covers.
describe("acknowledging an unreviewed token edit", () => {
  const AT = "2026-12-14T09:00:00.000Z";
  const schedule = {
    name: "Hourly",
    kind: "INTERVAL",
    intervalSeconds: 3600,
    timeZone: "UTC",
  };

  it("agentUpdateSchema takes the pair and turns the date into a Date", () => {
    const parsed = agentUpdateSchema.parse({
      scopes: ["logs:read"],
      acknowledgeTokenEdit: true,
      expectedTokenPromptEditAt: AT,
    });

    expect(parsed.expectedTokenPromptEditAt).toEqual(new Date(AT));
  });

  it("refuses acknowledgeTokenEdit: true without the date, on all three dashboard schemas", () => {
    expect(
      agentUpdateSchema.safeParse({
        scopes: [],
        acknowledgeTokenEdit: true,
      }).success,
    ).toBe(false);
    expect(
      agentScheduleCreateSchema.safeParse({
        ...schedule,
        acknowledgeTokenEdit: true,
      }).success,
    ).toBe(false);
    expect(
      agentScheduleUpdateSchema.safeParse({
        isActive: true,
        acknowledgeTokenEdit: true,
      }).success,
    ).toBe(false);
  });

  it("accepts the date alone or acknowledgeTokenEdit: false", () => {
    expect(
      agentUpdateSchema.safeParse({
        maxSteps: 3,
        expectedTokenPromptEditAt: AT,
      }).success,
    ).toBe(true);
    expect(
      agentUpdateSchema.safeParse({ maxSteps: 3, acknowledgeTokenEdit: false })
        .success,
    ).toBe(true);
  });

  it("is not an update by itself", () => {
    expect(
      agentUpdateSchema.safeParse({
        acknowledgeTokenEdit: true,
        expectedTokenPromptEditAt: AT,
      }).success,
    ).toBe(false);
    expect(
      agentScheduleUpdateSchema.safeParse({
        acknowledgeTokenEdit: true,
        expectedTokenPromptEditAt: AT,
      }).success,
    ).toBe(false);
  });

  it("refuses a date that is not an ISO timestamp", () => {
    for (const value of ["yesterday", "2026-12-14", 1_765_000_000_000, null]) {
      expect(
        agentUpdateSchema.safeParse({
          maxSteps: 3,
          expectedTokenPromptEditAt: value,
        }).success,
        String(value),
      ).toBe(false);
    }
  });

  it("the schedule schemas carry the pair too", () => {
    const create = agentScheduleCreateSchema.parse({
      ...schedule,
      acknowledgeTokenEdit: true,
      expectedTokenPromptEditAt: AT,
    });
    const update = agentScheduleUpdateSchema.parse({
      isActive: true,
      acknowledgeTokenEdit: true,
      expectedTokenPromptEditAt: AT,
    });

    expect(create.expectedTokenPromptEditAt).toEqual(new Date(AT));
    expect(update.expectedTokenPromptEditAt).toEqual(new Date(AT));
  });

  it("agentTokenReviewSchema needs exactly the date", () => {
    expect(
      agentTokenReviewSchema.parse({ expectedTokenPromptEditAt: AT })
        .expectedTokenPromptEditAt,
    ).toEqual(new Date(AT));
    expect(agentTokenReviewSchema.safeParse({}).success).toBe(false);
    expect(
      agentTokenReviewSchema.safeParse({
        expectedTokenPromptEditAt: AT,
        acknowledgeTokenEdit: true,
      }).success,
    ).toBe(false);
  });
});
