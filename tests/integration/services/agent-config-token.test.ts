import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { db } from "@/lib/db";
import type { TokenScope } from "@/lib/mcp/scopes";
import * as agentsService from "@/lib/services/agents";
import * as runsService from "@/lib/services/agent-runs";
import * as schedulesService from "@/lib/services/agent-schedules";
import * as webhookTokensService from "@/lib/services/webhookTokens";
import {
  AgentChangedError,
  AgentDelegationError,
  TOKEN_AGENT_LIMIT,
  TokenAgentLimitError,
  createAgentAsToken,
  updateAgentAsToken,
  type TokenWriter,
} from "@/lib/services/agent-config-token";

// FR-AGT-007, AC-AGT-017 and 019 against the real database: the delegation
// ceiling on the stored row, the updatedAt guard with its single retry, the
// atomic review flag, the journal, the refusal log and the per-token cap.

const SECRET_TEXT = `SECRET-INSTRUCTION-${randomUUID()}`;

let workspaceId: string;
let otherWorkspaceId: string;

function writer(
  scopes: readonly TokenScope[],
  overrides: Partial<TokenWriter> = {},
): TokenWriter {
  return {
    tokenId: `tok-${randomUUID()}`,
    tokenName: "config bot",
    workspaceId,
    scopes: ["agents:read", "agents:write", ...scopes],
    ...overrides,
  };
}

let seq = 0;
const unique = (label: string) =>
  `${label} ${++seq} ${randomUUID().slice(0, 8)}`;

async function seedAgent(data: {
  scopes?: string[];
  systemKey?: string;
  isActive?: boolean;
}) {
  return db.agent.create({
    data: {
      workspaceId,
      name: unique("seed"),
      normalizedName: unique("seed"),
      instructions: "Operator-written instructions.",
      ...data,
    },
  });
}

async function row(id: string) {
  return db.agent.findUniqueOrThrow({ where: { id } });
}

async function activityFor(tokenId: string) {
  return db.activity.findMany({ where: { workspaceId, operatorId: tokenId } });
}

beforeAll(async () => {
  const [a, b] = await Promise.all(
    ["agent-config-token", "agent-config-token-other"].map((slug) =>
      db.workspace.create({
        data: {
          name: slug,
          slug: `${slug}-${randomUUID()}`,
          updatedAt: new Date(),
        },
      }),
    ),
  );
  workspaceId = a.id;
  otherWorkspaceId = b.id;
});

afterAll(async () => {
  for (const id of [workspaceId, otherWorkspaceId]) {
    if (id) await db.workspace.delete({ where: { id } }).catch(() => {});
  }
});

beforeEach(async () => {
  await db.agent.deleteMany({
    where: { workspaceId: { in: [workspaceId, otherWorkspaceId] } },
  });
  await db.activity.deleteMany({ where: { workspaceId } });
  await db.logEntry.deleteMany({ where: { workspaceId } });
});

describe("create", () => {
  it("creates within the token's rights, flags the prompt and journals without the text", async () => {
    const token = writer(["logs:read"]);
    const at = new Date("2026-12-14T10:00:00.000Z");

    const created = await createAgentAsToken(
      token,
      { name: "Night watch", instructions: SECRET_TEXT, scopes: ["logs:read"] },
      "rest",
      { now: () => at },
    );

    expect(created.scopes).toEqual(["logs:read"]);
    expect(created.tokenPromptEdit).toEqual({
      tokenId: token.tokenId,
      at,
      pending: true,
    });
    const stored = await row(created.id);
    expect(stored).toMatchObject({
      tokenPromptEditTokenId: token.tokenId,
      tokenPromptEditPending: true,
      reportOnCompletion: false,
      appConnectionIds: [],
      mcpServerIds: [],
    });

    const [entry] = await activityFor(token.tokenId);
    expect(entry).toMatchObject({
      action: "create",
      entityType: "agent",
      entityId: created.id,
      operatorName: "config bot",
    });
    const details = JSON.parse(entry.details!);
    expect(details).toMatchObject({
      via: "token",
      surface: "rest",
      scopesAdded: ["logs:read"],
      scopesRemoved: [],
    });
    expect(details.fields).toEqual(
      expect.arrayContaining(["name", "instructions", "scopes"]),
    );
    expect(entry.details).not.toContain(SECRET_TEXT);
  });

  it("refuses scopes beyond the token, naming them, and writes nothing", async () => {
    const token = writer(["logs:read"]);

    await expect(
      createAgentAsToken(
        token,
        {
          name: "Too much",
          instructions: "x",
          scopes: ["logs:read", "mail:write"],
        },
        "mcp",
      ),
    ).rejects.toMatchObject({
      code: "AGENT_EXCEEDS_TOKEN",
      missingScopes: ["mail:write"],
    });
    expect(await db.agent.count({ where: { workspaceId } })).toBe(0);
  });

  it("refuses a token that lacks agents:read even if it holds agents:write", async () => {
    const token = writer([], { scopes: ["agents:write", "logs:read"] });

    await expect(
      createAgentAsToken(token, { name: "x", instructions: "y" }, "mcp"),
    ).rejects.toMatchObject({ code: "AGENTS_READ_REQUIRED" });
  });

  it("answers a duplicate name as the dashboard does", async () => {
    const token = writer([]);
    await createAgentAsToken(token, { name: "Same", instructions: "a" }, "mcp");

    await expect(
      createAgentAsToken(token, { name: "same", instructions: "b" }, "mcp"),
    ).rejects.toBeInstanceOf(agentsService.AgentNameConflictError);
  });

  it("refuses the system agent's name, in any spelling, and writes nothing (SEC-C2-005)", async () => {
    const token = writer([]);

    for (const name of ["Executive brief agent", "  EXECUTIVE  brief AGENT "]) {
      await expect(
        createAgentAsToken(token, { name, instructions: "a" }, "mcp"),
      ).rejects.toBeInstanceOf(agentsService.AgentNameConflictError);
    }
    expect(await db.agent.count({ where: { workspaceId } })).toBe(0);
    expect(await activityFor(token.tokenId)).toHaveLength(0);
  });

  it("refuses a rename to the system agent's name and keeps the old name", async () => {
    const token = writer(["logs:read"]);
    const agent = await createAgentAsToken(
      token,
      { name: unique("renamed"), instructions: "a", scopes: ["logs:read"] },
      "mcp",
    );

    await expect(
      updateAgentAsToken(
        token,
        agent.id,
        { name: "executive brief agent" },
        "mcp",
      ),
    ).rejects.toBeInstanceOf(agentsService.AgentNameConflictError);
    expect((await row(agent.id)).name).toBe(agent.name);
  });
});

describe("update: the review flag", () => {
  it("sets the flag, the date and the token id in the same write as a changed prompt", async () => {
    const agent = await seedAgent({ scopes: ["logs:read"] });
    const token = writer(["logs:read"]);
    const at = new Date("2026-12-14T11:00:00.000Z");

    await updateAgentAsToken(
      token,
      agent.id,
      { instructions: SECRET_TEXT },
      "mcp",
      { now: () => at },
    );

    expect(await row(agent.id)).toMatchObject({
      instructions: SECRET_TEXT,
      tokenPromptEditAt: at,
      tokenPromptEditTokenId: token.tokenId,
      tokenPromptEditPending: true,
    });
    const [entry] = await activityFor(token.tokenId);
    expect(entry.action).toBe("update");
    expect(JSON.parse(entry.details!).fields).toEqual(["instructions"]);
    expect(entry.details).not.toContain(SECRET_TEXT);
  });

  it("leaves the flag alone when nothing prompt-related actually changed", async () => {
    const agent = await seedAgent({ scopes: ["logs:read"] });
    const token = writer(["logs:read"]);

    await updateAgentAsToken(
      token,
      agent.id,
      {
        instructions: agent.instructions,
        name: agent.name,
        description: "Reads the logs",
        maxSteps: 5,
      },
      "mcp",
    );

    const stored = await row(agent.id);
    expect(stored.tokenPromptEditPending).toBe(false);
    expect(stored.tokenPromptEditAt).toBeNull();
    expect(stored.tokenPromptEditTokenId).toBeNull();
    const [entry] = await activityFor(token.tokenId);
    expect(JSON.parse(entry.details!).fields.sort()).toEqual([
      "description",
      "maxSteps",
    ]);
  });

  it("writes nothing, journals nothing and keeps updatedAt when no field differs (SEC-C2R-003)", async () => {
    const agent = await seedAgent({ scopes: ["logs:read"] });
    const token = writer(["logs:read"]);
    const before = await row(agent.id);

    const view = await updateAgentAsToken(
      token,
      agent.id,
      {
        name: agent.name,
        instructions: agent.instructions,
        scopes: ["logs:read"],
      },
      "mcp",
    );

    expect(view.id).toBe(agent.id);
    const stored = await row(agent.id);
    expect(stored.updatedAt).toEqual(before.updatedAt);
    expect(stored.tokenPromptEditPending).toBe(false);
    expect(stored.tokenPromptEditAt).toBeNull();
    expect(await activityFor(token.tokenId)).toEqual([]);
  });

  it("flags a rename", async () => {
    const agent = await seedAgent({});
    await updateAgentAsToken(
      writer([]),
      agent.id,
      { name: unique("Renamed") },
      "rest",
    );

    expect((await row(agent.id)).tokenPromptEditPending).toBe(true);
  });

  it("pauses without flagging", async () => {
    const agent = await seedAgent({});
    await updateAgentAsToken(writer([]), agent.id, { isActive: false }, "rest");

    const stored = await row(agent.id);
    expect(stored.isActive).toBe(false);
    expect(stored.tokenPromptEditPending).toBe(false);
  });
});

describe("update: the updatedAt guard", () => {
  it("retries once after a race and succeeds", async () => {
    const agent = await seedAgent({});
    const attempts: number[] = [];

    const result = await updateAgentAsToken(
      writer([]),
      agent.id,
      { description: "after the race" },
      "mcp",
      {
        now: () => new Date(),
        afterGuardRead: async (attempt) => {
          attempts.push(attempt);
          if (attempt === 0) {
            await db.agent.update({
              where: { id: agent.id },
              data: { lastRunAt: new Date() },
            });
          }
        },
      },
    );

    expect(attempts).toEqual([0, 1]);
    expect(result.description).toBe("after the race");
  });

  it("answers AGENT_CHANGED on a second race and changes nothing", async () => {
    const agent = await seedAgent({});

    await expect(
      updateAgentAsToken(
        writer([]),
        agent.id,
        { instructions: SECRET_TEXT },
        "mcp",
        {
          now: () => new Date(),
          afterGuardRead: async () => {
            await db.agent.update({
              where: { id: agent.id },
              data: { lastRunAt: new Date() },
            });
          },
        },
      ),
    ).rejects.toBeInstanceOf(AgentChangedError);

    const stored = await row(agent.id);
    expect(stored.instructions).toBe(agent.instructions);
    expect(stored.tokenPromptEditPending).toBe(false);
  });

  it("absorbs a run finishing between the read and the write (touchAgentLastRun)", async () => {
    const agent = await seedAgent({});
    await db.providerCredential.create({
      data: {
        workspaceId,
        provider: "OPENAI_COMPATIBLE",
        label: "Mock model",
        encryptedData: "x",
        iv: "x",
        authTag: "x",
        maskedHint: "****",
      },
    });
    await runsService.createManualRun(workspaceId, agent.id, null);
    const [claim] = (await runsService.claimDueAgentRuns(5)).filter(
      (c) => c.workspaceId === workspaceId,
    );

    const result = await updateAgentAsToken(
      writer([]),
      agent.id,
      { description: "edited while a run finished" },
      "mcp",
      {
        now: () => new Date(),
        afterGuardRead: async (attempt) => {
          if (attempt === 0) {
            await runsService.completeRun(claim, {
              summary: "done",
              stopReason: "stop",
            });
          }
        },
      },
    );

    expect(result.description).toBe("edited while a run finished");
    expect((await row(agent.id)).lastRunAt).not.toBeNull();
  });

  it("a schedule created in the race moves updatedAt, so the retry sees it and closes the prompt", async () => {
    const agent = await seedAgent({});

    await expect(
      updateAgentAsToken(
        writer([]),
        agent.id,
        { instructions: SECRET_TEXT },
        "mcp",
        {
          now: () => new Date(),
          afterGuardRead: async (attempt) => {
            if (attempt === 0) {
              await schedulesService.createSchedule(workspaceId, agent.id, {
                name: "Hourly",
                kind: "INTERVAL",
                intervalSeconds: 3600,
                timeZone: "UTC",
              });
            }
          },
        },
      ),
    ).rejects.toMatchObject({ code: "AGENT_SCHEDULED" });
    expect((await row(agent.id)).instructions).toBe(agent.instructions);
  });
});

describe("update: the delegation ceiling on the stored row", () => {
  it("refuses an agent that holds a scope the token does not", async () => {
    const agent = await seedAgent({ scopes: ["logs:read", "mail:write"] });

    await expect(
      updateAgentAsToken(
        writer(["logs:read"]),
        agent.id,
        { instructions: "new" },
        "mcp",
      ),
    ).rejects.toMatchObject({
      code: "AGENT_EXCEEDS_TOKEN",
      missingScopes: ["mail:write"],
    });
    expect((await row(agent.id)).instructions).toBe(agent.instructions);
  });

  it("refuses an agent holding apps:read and one holding an unknown scope", async () => {
    const apps = await seedAgent({ scopes: ["logs:read", "apps:read"] });
    const future = await seedAgent({ scopes: ["logs:read", "future:x"] });

    for (const agent of [apps, future]) {
      await expect(
        updateAgentAsToken(
          writer(["logs:read"]),
          agent.id,
          { description: "x" },
          "rest",
        ),
      ).rejects.toMatchObject({ code: "AGENT_EXCEEDS_TOKEN" });
    }
  });

  it("refuses the executive-brief (systemKey) agent", async () => {
    const brief = await seedAgent({ systemKey: "executive-briefs" });

    await expect(
      updateAgentAsToken(writer([]), brief.id, { isActive: false }, "rest"),
    ).rejects.toMatchObject({ code: "AGENT_PROTECTED" });
    expect((await row(brief.id)).isActive).toBe(true);
  });

  it("refuses scopes beyond the token on update", async () => {
    const agent = await seedAgent({ scopes: ["logs:read"] });

    await expect(
      updateAgentAsToken(
        writer(["logs:read"]),
        agent.id,
        { scopes: ["logs:read", "mail:read"] },
        "mcp",
      ),
    ).rejects.toMatchObject({
      code: "AGENT_EXCEEDS_TOKEN",
      missingScopes: ["mail:read"],
    });
  });

  it("answers an agent of another workspace as not found", async () => {
    const foreign = await db.agent.create({
      data: {
        workspaceId: otherWorkspaceId,
        name: unique("theirs"),
        normalizedName: unique("theirs"),
        instructions: "Theirs.",
      },
    });

    await expect(
      updateAgentAsToken(writer([]), foreign.id, { name: "mine" }, "rest"),
    ).rejects.toBeInstanceOf(agentsService.AgentNotFoundError);
    expect((await row(foreign.id)).name).toBe(foreign.name);
  });
});

describe("update: an unreviewed token edit (rule 6)", () => {
  it("lets token B narrow but not widen an agent that token A edited", async () => {
    const a = writer(["logs:read", "mail:read"]);
    const b = writer(["logs:read", "mail:read"]);
    const agent = await createAgentAsToken(
      a,
      { name: unique("A's"), instructions: "A's text", scopes: ["logs:read"] },
      "mcp",
    );

    await expect(
      updateAgentAsToken(
        b,
        agent.id,
        { scopes: ["logs:read", "mail:read"] },
        "mcp",
      ),
    ).rejects.toMatchObject({ code: "AGENT_TOKEN_EDIT_UNREVIEWED" });
    expect((await row(agent.id)).scopes).toEqual(["logs:read"]);

    const narrowed = await updateAgentAsToken(
      b,
      agent.id,
      { scopes: [] },
      "mcp",
    );
    expect(narrowed.scopes).toEqual([]);
  });

  it("allows widening once the flag is clear", async () => {
    const agent = await seedAgent({ scopes: ["logs:read"] });

    const widened = await updateAgentAsToken(
      writer(["logs:read", "mail:read"]),
      agent.id,
      { scopes: ["logs:read", "mail:read"] },
      "mcp",
    );

    expect(widened.scopes).toEqual(["logs:read", "mail:read"]);
  });
});

describe("update: an agent with an active schedule (rule 4)", () => {
  it("closes the prompt, the ceilings and the scopes even while paused, but not description or a pause", async () => {
    const agent = await seedAgent({ scopes: ["logs:read"] });
    await schedulesService.createSchedule(workspaceId, agent.id, {
      name: "Hourly",
      kind: "INTERVAL",
      intervalSeconds: 3600,
      timeZone: "UTC",
    });
    await db.agent.update({
      where: { id: agent.id },
      data: { isActive: false },
    });
    const token = writer(["logs:read"]);

    for (const patch of [
      { instructions: "new" },
      { name: unique("renamed") },
      { maxTokens: 5000 },
      { scopes: [] },
    ]) {
      await expect(
        updateAgentAsToken(token, agent.id, patch, "mcp"),
      ).rejects.toMatchObject({ code: "AGENT_SCHEDULED" });
    }

    await updateAgentAsToken(token, agent.id, { description: "ok" }, "mcp");
    await updateAgentAsToken(token, agent.id, { isActive: false }, "mcp");
    expect(await row(agent.id)).toMatchObject({
      description: "ok",
      instructions: agent.instructions,
      isActive: false,
      tokenPromptEditPending: false,
    });
  });

  it("opens again when the schedule is inactive", async () => {
    const agent = await seedAgent({});
    await schedulesService.createSchedule(workspaceId, agent.id, {
      name: "Off",
      kind: "INTERVAL",
      intervalSeconds: 3600,
      timeZone: "UTC",
      isActive: false,
    });

    await updateAgentAsToken(
      writer([]),
      agent.id,
      { instructions: "ok" },
      "mcp",
    );
  });
});

describe("create carries fields over by name", () => {
  it("stores none of the keys a token may never set, even if a surface skips the parse", async () => {
    const token = writer(["logs:read"]);
    const smuggled = {
      name: unique("smuggle"),
      instructions: "x",
      reportOnCompletion: true,
      appConnectionIds: ["app-1"],
      mcpServerIds: ["srv-1"],
      isActive: false,
    } as unknown as Parameters<typeof createAgentAsToken>[1];

    const created = await createAgentAsToken(token, smuggled, "mcp");

    expect(await row(created.id)).toMatchObject({
      reportOnCompletion: false,
      appConnectionIds: [],
      mcpServerIds: [],
      isActive: true,
    });
    const [entry] = await activityFor(token.tokenId);
    expect(JSON.parse(entry.details!).fields.sort()).toEqual([
      "instructions",
      "name",
    ]);
  });
});

describe("refusals", () => {
  it("log a warning without the instruction text and write no Activity", async () => {
    const agent = await seedAgent({ systemKey: "executive-briefs" });
    const token = writer(["logs:read"]);

    await expect(
      updateAgentAsToken(token, agent.id, { instructions: SECRET_TEXT }, "mcp"),
    ).rejects.toBeInstanceOf(AgentDelegationError);

    const entry = await vi.waitFor(async () => {
      const found = await db.logEntry.findFirst({
        where: { workspaceId, source: "agent-config-token" },
      });
      expect(found).not.toBeNull();
      return found!;
    });
    expect(entry.level).toBe("warn");
    expect(entry.message).toBe("Token write refused");
    expect(JSON.parse(entry.details!)).toEqual({
      tokenId: token.tokenId,
      agentId: agent.id,
      missingScopes: [],
      reason: "AGENT_PROTECTED",
      surface: "mcp",
    });
    expect(entry.details).not.toContain(SECRET_TEXT);
    expect(await activityFor(token.tokenId)).toEqual([]);
  });
});

describe("runs keep their snapshot (AC-AGT-020)", () => {
  it("is unchanged by a token edit made after the run was queued", async () => {
    const agent = await seedAgent({ scopes: ["logs:read"] });
    const run = await runsService.createManualRun(workspaceId, agent.id, "go");
    expect(run).not.toBeNull();

    await updateAgentAsToken(
      writer(["logs:read"]),
      agent.id,
      { instructions: "Rewritten by a token.", scopes: [] },
      "mcp",
    );

    const claimed = (await runsService.claimDueAgentRuns(5)).filter(
      (c) => c.id === run!.id,
    );
    const state = await runsService.loadRunState(claimed[0]);
    expect(state.instructions).toBe("Operator-written instructions.");
    expect(state.scopes).toEqual(["logs:read"]);
  });
});

describe("the per-token cap of created agents", () => {
  async function createMany(token: TokenWriter, count: number) {
    const ids: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const agent = await createAgentAsToken(
        token,
        { name: unique("bulk"), instructions: "x" },
        "rest",
      );
      ids.push(agent.id);
    }
    return ids;
  }

  it("refuses the 21st agent, frees a slot on delete, and counts per token", async () => {
    const token = writer([]);
    const ids = await createMany(token, TOKEN_AGENT_LIMIT);

    await expect(
      createAgentAsToken(token, { name: "21st", instructions: "x" }, "rest"),
    ).rejects.toBeInstanceOf(TokenAgentLimitError);
    expect(await db.agent.count({ where: { workspaceId } })).toBe(20);

    // Another token is unaffected.
    await createAgentAsToken(
      writer([]),
      { name: unique("other token"), instructions: "x" },
      "rest",
    );

    await agentsService.deleteAgent(workspaceId, ids[0]);
    await createAgentAsToken(
      token,
      { name: unique("after delete"), instructions: "x" },
      "rest",
    );
  });

  it("lets exactly TOKEN_AGENT_LIMIT of parallel creates through at the boundary (SEC-C2-004)", async () => {
    const token = writer([]);
    await createMany(token, TOKEN_AGENT_LIMIT - 3);

    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        createAgentAsToken(
          token,
          { name: unique("race"), instructions: "x" },
          "rest",
        ),
      ),
    );

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    const rejected = results.filter((r) => r.status === "rejected");
    expect(rejected).toHaveLength(5);
    for (const r of rejected) {
      expect(r.reason).toBeInstanceOf(TokenAgentLimitError);
    }
    expect(await db.agent.count({ where: { workspaceId } })).toBe(
      TOKEN_AGENT_LIMIT,
    );
    expect(
      await db.activity.count({
        where: { workspaceId, operatorId: token.tokenId, action: "create" },
      }),
    ).toBe(TOKEN_AGENT_LIMIT);
  });

  it("starts again after the operator rotates the token", async () => {
    const created = await webhookTokensService.create(workspaceId, "rotating", [
      "agents:read",
      "agents:write",
    ]);
    const first = writer([], { tokenId: created.id });
    await createMany(first, TOKEN_AGENT_LIMIT);
    await expect(
      createAgentAsToken(first, { name: "over", instructions: "x" }, "rest"),
    ).rejects.toBeInstanceOf(TokenAgentLimitError);

    const rotated = await webhookTokensService.rotate(created.id, workspaceId);
    await createAgentAsToken(
      writer([], { tokenId: rotated.id }),
      { name: unique("fresh"), instructions: "x" },
      "rest",
    );
  });
});
