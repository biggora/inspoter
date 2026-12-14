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
import { updateAgentAsToken } from "@/lib/services/agent-config-token";
import { db } from "@/lib/db";
import * as agentsService from "@/lib/services/agents";
import * as skillsService from "@/lib/services/skills";

let workspaceId: string;
let otherWorkspaceId: string;

async function makeWorkspace(slugPrefix: string): Promise<string> {
  const workspace = await db.workspace.create({
    data: {
      name: "Agents test workspace",
      slug: `${slugPrefix}-${randomUUID()}`,
      updatedAt: new Date(),
    },
  });
  return workspace.id;
}

async function makeAgent(id: string, name: string) {
  return agentsService.createAgent(id, {
    name,
    instructions: "Report what changed.",
  });
}

async function makeSkill(id: string, name: string) {
  return skillsService.createSkill(id, {
    name,
    description: "One line.",
    instructions: "Body.",
  });
}

beforeAll(async () => {
  workspaceId = await makeWorkspace("agents");
  otherWorkspaceId = await makeWorkspace("agents-other");
});

afterAll(async () => {
  for (const id of [workspaceId, otherWorkspaceId]) {
    if (id) await db.workspace.delete({ where: { id } }).catch(() => {});
  }
});

beforeEach(async () => {
  const workspaces = { in: [workspaceId, otherWorkspaceId] };
  await db.agent.deleteMany({ where: { workspaceId: workspaces } });
  await db.skill.deleteMany({ where: { workspaceId: workspaces } });
});

describe("agent CRUD", () => {
  it("round-trips an agent through create, read, update and delete", async () => {
    const created = await agentsService.createAgent(workspaceId, {
      name: "Night watch",
      description: "Overnight summary",
      instructions: "Summarize what broke overnight.",
      scopes: ["logs:read", "alerts:read"],
    });
    // Stored in the order the caller sent; the scope picker already emits
    // them in MCP_SCOPES order, so no second canonicalization is needed.
    expect(created.scopes).toEqual(["logs:read", "alerts:read"]);
    expect(created.skillCount).toBe(0);
    expect(created.maxSteps).toBe(8);

    const read = await agentsService.getAgent(workspaceId, created.id);
    expect(read.instructions).toBe("Summarize what broke overnight.");

    const updated = await agentsService.updateAgent(workspaceId, created.id, {
      scopes: ["kanban:read", "kanban:write"],
      isActive: false,
    });
    expect(updated.scopes).toEqual(["kanban:read", "kanban:write"]);
    expect(updated.isActive).toBe(false);

    await agentsService.deleteAgent(workspaceId, created.id);
    await expect(
      agentsService.getAgent(workspaceId, created.id),
    ).rejects.toBeInstanceOf(agentsService.AgentNotFoundError);
  });

  it("rejects a second agent with the same normalized name", async () => {
    await makeAgent(workspaceId, "Night Watch");
    await expect(
      makeAgent(workspaceId, "  night   watch "),
    ).rejects.toBeInstanceOf(agentsService.AgentNameConflictError);
  });

  it("keeps the same name available in another workspace", async () => {
    await makeAgent(workspaceId, "Night watch");
    await expect(
      makeAgent(otherWorkspaceId, "Night watch"),
    ).resolves.toMatchObject({ name: "Night watch" });
  });

  it("does not disclose an agent from another workspace", async () => {
    const foreign = await makeAgent(otherWorkspaceId, "Foreign");
    await expect(
      agentsService.getAgent(workspaceId, foreign.id),
    ).rejects.toBeInstanceOf(agentsService.AgentNotFoundError);
    await expect(
      agentsService.updateAgent(workspaceId, foreign.id, { isActive: false }),
    ).rejects.toBeInstanceOf(agentsService.AgentNotFoundError);
    await expect(
      agentsService.deleteAgent(workspaceId, foreign.id),
    ).rejects.toBeInstanceOf(agentsService.AgentNotFoundError);
  });

  it("drops a scope no longer known to this deployment on read", async () => {
    const agent = await makeAgent(workspaceId, "Legacy");
    // Written by a newer deployment that knows a scope this one does not.
    await db.agent.update({
      where: { id: agent.id },
      data: { scopes: ["logs:read", "quantum:write"] },
    });
    const read = await agentsService.getAgent(workspaceId, agent.id);
    expect(read.scopes).toEqual(["logs:read"]);
  });
});

describe("skill CRUD", () => {
  it("rejects a tool name the catalogue does not contain", async () => {
    await expect(
      skillsService.createSkill(workspaceId, {
        name: "Typo",
        description: "…",
        instructions: "…",
        toolNames: ["logs_search", "logs_serch"],
      }),
    ).rejects.toMatchObject({ unknownTools: ["logs_serch"] });
  });

  it("accepts a tool name the catalogue does contain", async () => {
    const skill = await skillsService.createSkill(workspaceId, {
      name: "Log reader",
      description: "…",
      instructions: "…",
      toolNames: ["logs_search"],
    });
    expect(skill.toolNames).toEqual(["logs_search"]);
  });

  it("accepts a management agent tool name", async () => {
    const skill = await skillsService.createSkill(workspaceId, {
      name: "Brief reader",
      description: "…",
      instructions: "…",
      toolNames: ["management_snapshot_get"],
    });
    expect(skill.toolNames).toEqual(["management_snapshot_get"]);
  });
});

describe("setAgentSkills", () => {
  it("stores the attachment order the caller sent", async () => {
    const agent = await makeAgent(workspaceId, "Ordered");
    const first = await makeSkill(workspaceId, "Alpha");
    const second = await makeSkill(workspaceId, "Beta");

    const withSkills = await agentsService.setAgentSkills(
      workspaceId,
      agent.id,
      [second.id, first.id],
    );
    expect(withSkills.skills.map((skill) => skill.name)).toEqual([
      "Beta",
      "Alpha",
    ]);
    expect(withSkills.skillCount).toBe(2);

    // Replacing the set is also how it is reordered.
    const reordered = await agentsService.setAgentSkills(
      workspaceId,
      agent.id,
      [first.id, second.id],
    );
    expect(reordered.skills.map((skill) => skill.name)).toEqual([
      "Alpha",
      "Beta",
    ]);
  });

  it("detaches everything when given an empty list", async () => {
    const agent = await makeAgent(workspaceId, "Emptied");
    const skill = await makeSkill(workspaceId, "Alpha");
    await agentsService.setAgentSkills(workspaceId, agent.id, [skill.id]);

    const cleared = await agentsService.setAgentSkills(
      workspaceId,
      agent.id,
      [],
    );
    expect(cleared.skills).toEqual([]);
  });

  it("refuses a skill from another workspace", async () => {
    const agent = await makeAgent(workspaceId, "Borrower");
    const foreign = await makeSkill(otherWorkspaceId, "Foreign");

    await expect(
      agentsService.setAgentSkills(workspaceId, agent.id, [foreign.id]),
    ).rejects.toBeInstanceOf(agentsService.SkillNotInWorkspaceError);

    const unchanged = await agentsService.getAgent(workspaceId, agent.id);
    expect(unchanged.skills).toEqual([]);
  });

  it("detaches a deleted skill without touching the agent", async () => {
    const agent = await makeAgent(workspaceId, "Survivor");
    const skill = await makeSkill(workspaceId, "Temporary");
    await agentsService.setAgentSkills(workspaceId, agent.id, [skill.id]);

    await skillsService.deleteSkill(workspaceId, skill.id);

    const after = await agentsService.getAgent(workspaceId, agent.id);
    expect(after.skills).toEqual([]);
    expect(after.isActive).toBe(true);
  });
});

// A bare row is enough: the agent service only asks whether the id exists in
// the workspace, never for the secret.
async function makeConnection(id: string, label: string) {
  const row = await db.appConnection.create({
    data: {
      workspaceId: id,
      app: "SEERR",
      label,
      baseUrl: "http://nas.lan:5055",
      encryptedData: "x",
      iv: "x",
      authTag: "x",
      maskedHint: "",
    },
  });
  return row.id;
}

describe("agent app connections (FR-AGT-004 gate 3)", () => {
  beforeEach(async () => {
    await db.appConnection.deleteMany({
      where: { workspaceId: { in: [workspaceId, otherWorkspaceId] } },
    });
  });

  it("defaults to no connections and saves the workspace's own ids", async () => {
    const own = await makeConnection(workspaceId, "Requests");
    const created = await agentsService.createAgent(workspaceId, {
      name: "Requester",
      instructions: "Check the queue.",
      scopes: ["apps:read"],
    });
    expect(created.appConnectionIds).toEqual([]);
    expect(created.scopes).toEqual(["apps:read"]);

    const updated = await agentsService.updateAgent(workspaceId, created.id, {
      appConnectionIds: [own],
    });
    expect(updated.appConnectionIds).toEqual([own]);
    expect(
      (await agentsService.listAgents(workspaceId))[0].appConnectionIds,
    ).toEqual([own]);

    const created2 = await agentsService.createAgent(workspaceId, {
      name: "Second",
      instructions: "Check it.",
      appConnectionIds: [own],
    });
    expect(created2.appConnectionIds).toEqual([own]);
  });

  it("answers an unknown id and another workspace's id identically", async () => {
    const foreign = await makeConnection(otherWorkspaceId, "Foreign");
    const agent = await makeAgent(workspaceId, "Probe");
    const rejection = agentsService.AppConnectionNotInWorkspaceError;

    const errors: unknown[] = [];
    for (const id of ["does-not-exist", foreign]) {
      errors.push(
        await agentsService
          .updateAgent(workspaceId, agent.id, { appConnectionIds: [id] })
          .catch((error: unknown) => error),
        await agentsService
          .createAgent(workspaceId, {
            name: `Probe ${id.slice(0, 6)}`,
            instructions: "Check.",
            appConnectionIds: [id],
          })
          .catch((error: unknown) => error),
      );
    }
    for (const error of errors) expect(error).toBeInstanceOf(rejection);
    expect(new Set(errors.map((e) => (e as Error).message)).size).toBe(1);
    expect(
      (await agentsService.getAgent(workspaceId, agent.id)).appConnectionIds,
    ).toEqual([]);
  });

  it("does not check the access level at save", async () => {
    const own = await makeConnection(workspaceId, "Closed");
    const agent = await makeAgent(workspaceId, "Closed target");
    await expect(
      agentsService.updateAgent(workspaceId, agent.id, {
        appConnectionIds: [own],
      }),
    ).resolves.toMatchObject({ appConnectionIds: [own] });
  });

  it("drops the id of a deleted connection from every DTO, without a cascade", async () => {
    const keep = await makeConnection(workspaceId, "Keep");
    const gone = await makeConnection(workspaceId, "Gone");
    const agent = await agentsService.createAgent(workspaceId, {
      name: "Two targets",
      instructions: "Check.",
      appConnectionIds: [keep, gone],
    });
    await db.appConnection.delete({ where: { id: gone } });

    expect(
      (await agentsService.getAgent(workspaceId, agent.id)).appConnectionIds,
    ).toEqual([keep]);
    expect(
      (await agentsService.listAgents(workspaceId))[0].appConnectionIds,
    ).toEqual([keep]);
    // Stored as written; only the read filters.
    expect(
      (await db.agent.findUniqueOrThrow({ where: { id: agent.id } }))
        .appConnectionIds,
    ).toEqual([keep, gone]);
    // A later save through the DTO would not resubmit the stale id.
    const saved = await agentsService.updateAgent(workspaceId, agent.id, {
      appConnectionIds: [keep],
    });
    expect(saved.appConnectionIds).toEqual([keep]);
  });
});

// A bare row again: the agent service only asks whether the id exists here.
async function makeMcpServer(id: string, prefix: string) {
  const row = await db.mcpServerConnection.create({
    data: {
      workspaceId: id,
      label: `Server ${prefix}`,
      prefix,
      url: "http://127.0.0.1:1/mcp",
      encryptedData: "x",
      iv: "x",
      authTag: "x",
      maskedHint: "",
    },
  });
  return row.id;
}

describe("agent MCP servers (slice B1)", () => {
  beforeEach(async () => {
    await db.mcpServerConnection.deleteMany({
      where: { workspaceId: { in: [workspaceId, otherWorkspaceId] } },
    });
    await db.appConnection.deleteMany({
      where: { workspaceId: { in: [workspaceId, otherWorkspaceId] } },
    });
  });

  it("defaults to no servers and saves the workspace's own ids", async () => {
    const own = await makeMcpServer(workspaceId, "own");
    const created = await agentsService.createAgent(workspaceId, {
      name: "Mcp user",
      instructions: "Use it.",
    });
    expect(created.mcpServerIds).toEqual([]);

    const updated = await agentsService.updateAgent(workspaceId, created.id, {
      mcpServerIds: [own],
    });
    expect(updated.mcpServerIds).toEqual([own]);
    expect(updated.appConnectionIds).toEqual([]);
    expect(
      (await agentsService.listAgents(workspaceId))[0].mcpServerIds,
    ).toEqual([own]);

    const created2 = await agentsService.createAgent(workspaceId, {
      name: "Mcp user 2",
      instructions: "Use it.",
      mcpServerIds: [own],
    });
    expect(created2.mcpServerIds).toEqual([own]);
  });

  it("answers an unknown id, another workspace's id and an app connection's id identically", async () => {
    const foreign = await makeMcpServer(otherWorkspaceId, "foreign");
    const app = await makeConnection(workspaceId, "Not an MCP server");
    const agent = await makeAgent(workspaceId, "Mcp probe");
    const rejection = agentsService.McpServerNotInWorkspaceError;

    const errors: unknown[] = [];
    for (const id of ["does-not-exist", foreign, app]) {
      errors.push(
        await agentsService
          .updateAgent(workspaceId, agent.id, { mcpServerIds: [id] })
          .catch((error: unknown) => error),
        await agentsService
          .createAgent(workspaceId, {
            name: `Mcp probe ${id.slice(0, 6)}`,
            instructions: "Check.",
            mcpServerIds: [id],
          })
          .catch((error: unknown) => error),
      );
    }
    for (const error of errors) expect(error).toBeInstanceOf(rejection);
    expect(new Set(errors.map((e) => (e as Error).message)).size).toBe(1);
    expect(
      (await agentsService.getAgent(workspaceId, agent.id)).mcpServerIds,
    ).toEqual([]);
  });

  it("drops the id of a deleted server from every DTO, without a cascade", async () => {
    const keep = await makeMcpServer(workspaceId, "keep");
    const gone = await makeMcpServer(workspaceId, "gone");
    const agent = await agentsService.createAgent(workspaceId, {
      name: "Two servers",
      instructions: "Check.",
      mcpServerIds: [keep, gone],
    });
    await db.mcpServerConnection.delete({ where: { id: gone } });

    expect(
      (await agentsService.getAgent(workspaceId, agent.id)).mcpServerIds,
    ).toEqual([keep]);
    expect(
      (await agentsService.listAgents(workspaceId))[0].mcpServerIds,
    ).toEqual([keep]);
    expect(
      (await db.agent.findUniqueOrThrow({ where: { id: agent.id } }))
        .mcpServerIds,
    ).toEqual([keep, gone]);
    const saved = await agentsService.updateAgent(workspaceId, agent.id, {
      mcpServerIds: [keep],
    });
    expect(saved.mcpServerIds).toEqual([keep]);
  });
});

// FR-AGT-007 / AC-AGT-019, operator side: the review flag a token's prompt
// edit leaves, what clears it, and what needs an acknowledgement of that very
// edit while it stands.
describe("an unreviewed token edit (operator side)", () => {
  const EDIT_AT = new Date("2026-12-14T09:00:00.000Z");
  const STALE_AT = new Date("2026-12-14T08:00:00.000Z");
  const ack = {
    acknowledgeTokenEdit: true,
    expectedTokenPromptEditAt: EDIT_AT,
  };
  const unreviewed = { code: "AGENT_TOKEN_EDIT_UNREVIEWED" };

  // The payload agent-dialog.tsx sends on every save: all fields, trimmed.
  function dialogPayload(
    agent: Awaited<ReturnType<typeof agentsService.getAgent>>,
    overrides: Record<string, unknown> = {},
  ) {
    return {
      name: agent.name,
      description: agent.description ?? "",
      instructions: agent.instructions,
      maxSteps: agent.maxSteps,
      maxTokens: agent.maxTokens,
      timeoutSeconds: agent.timeoutSeconds,
      reportOnCompletion: agent.reportOnCompletion,
      isActive: agent.isActive,
      ...overrides,
    };
  }

  async function flagged(
    data: {
      scopes?: Array<"logs:read" | "mail:read">;
      isActive?: boolean;
      pending?: boolean;
    } = {},
  ) {
    const agent = await agentsService.createAgent(workspaceId, {
      name: `Flagged ${randomUUID().slice(0, 8)}`,
      instructions: "Written by a token.",
      scopes: data.scopes ?? ["logs:read"],
      isActive: data.isActive ?? true,
    });
    await db.agent.update({
      where: { id: agent.id },
      data: {
        tokenPromptEditAt: EDIT_AT,
        tokenPromptEditTokenId: "tok-1",
        tokenPromptEditPending: data.pending ?? true,
      },
    });
    return agentsService.getAgent(workspaceId, agent.id);
  }

  const stored = (id: string) => db.agent.findUniqueOrThrow({ where: { id } });

  it("keeps the flag when the dialog saves the same instructions with a new limit or a pause", async () => {
    const agent = await flagged();

    const first = await agentsService.updateAgent(
      workspaceId,
      agent.id,
      dialogPayload(agent, { maxSteps: 12 }),
    );
    const second = await agentsService.updateAgent(
      workspaceId,
      agent.id,
      dialogPayload(agent, { maxSteps: 12, isActive: false }),
    );

    expect(first.changedFields).toEqual(["maxSteps"]);
    expect(second.changedFields).toEqual(["isActive"]);
    const row = await stored(agent.id);
    expect(row.tokenPromptEditPending).toBe(true);
    expect(row.tokenPromptEditAt).toEqual(EDIT_AT);
    expect(second.tokenPromptEdit).toMatchObject({ pending: true });
  });

  it("reports only what differs from the stored row, and nothing for an unchanged save", async () => {
    const agent = await flagged();

    const saved = await agentsService.updateAgent(
      workspaceId,
      agent.id,
      dialogPayload(agent),
    );
    const renamed = await agentsService.updateAgent(
      workspaceId,
      agent.id,
      dialogPayload(agent, { name: "Renamed", description: "Now described" }),
    );

    expect(saved.changedFields).toEqual([]);
    expect(renamed.changedFields.sort()).toEqual(["description", "name"]);
    expect((await stored(agent.id)).tokenPromptEditPending).toBe(true);
  });

  it("clears the flag only when the instructions really change, and keeps the date and token as history", async () => {
    const agent = await flagged();

    // A write that names no base date is never a review (SEC-C2-001).
    await agentsService.updateAgent(
      workspaceId,
      agent.id,
      dialogPayload(agent, { instructions: "Rewritten without a base." }),
    );
    expect((await stored(agent.id)).tokenPromptEditPending).toBe(true);

    const saved = await agentsService.updateAgent(
      workspaceId,
      agent.id,
      dialogPayload(agent, { instructions: "Reviewed and rewritten." }),
      { baseTokenPromptEditAt: EDIT_AT },
    );

    expect(saved.changedFields).toEqual(["instructions"]);
    const row = await stored(agent.id);
    expect(row.tokenPromptEditPending).toBe(false);
    expect(row.tokenPromptEditAt).toEqual(EDIT_AT);
    expect(row.tokenPromptEditTokenId).toBe("tok-1");
  });

  it("needs the acknowledgement to widen scopes, and refuses a stale date without writing", async () => {
    const agent = await flagged();
    const widened: { scopes: Array<"logs:read" | "mail:read"> } = {
      scopes: ["logs:read", "mail:read"],
    };

    await expect(
      agentsService.updateAgent(workspaceId, agent.id, widened),
    ).rejects.toMatchObject(unreviewed);
    await expect(
      agentsService.updateAgent(workspaceId, agent.id, widened, {
        acknowledgeTokenEdit: true,
        expectedTokenPromptEditAt: STALE_AT,
      }),
    ).rejects.toMatchObject(unreviewed);
    expect((await stored(agent.id)).scopes).toEqual(["logs:read"]);

    const saved = await agentsService.updateAgent(
      workspaceId,
      agent.id,
      widened,
      ack,
    );
    expect(saved.scopes).toEqual(["logs:read", "mail:read"]);
    // The acknowledgement is single-use and does not clear the flag.
    expect((await stored(agent.id)).tokenPromptEditPending).toBe(true);
  });

  it("treats an acknowledgement without the date as none", async () => {
    const agent = await flagged();

    await expect(
      agentsService.updateAgent(
        workspaceId,
        agent.id,
        { scopes: ["logs:read", "mail:read"] },
        { acknowledgeTokenEdit: true },
      ),
    ).rejects.toMatchObject(unreviewed);
    expect((await stored(agent.id)).scopes).toEqual(["logs:read"]);
  });

  it("needs the acknowledgement to widen the targets", async () => {
    const agent = await flagged();
    const server = await db.mcpServerConnection.create({
      data: {
        workspaceId,
        label: "Docs",
        prefix: `docs${randomUUID().slice(0, 6)}`,
        url: "https://mcp.example.invalid/mcp",
        encryptedData: "x",
        iv: "x",
        authTag: "x",
        maskedHint: "****",
        updatedAt: new Date(),
      },
    });

    await expect(
      agentsService.updateAgent(workspaceId, agent.id, {
        mcpServerIds: [server.id],
      }),
    ).rejects.toMatchObject(unreviewed);
    const saved = await agentsService.updateAgent(
      workspaceId,
      agent.id,
      { mcpServerIds: [server.id] },
      ack,
    );
    expect(saved.mcpServerIds).toEqual([server.id]);
  });

  it("needs the acknowledgement to resume a paused agent", async () => {
    const agent = await flagged({ isActive: false });

    await expect(
      agentsService.updateAgent(workspaceId, agent.id, { isActive: true }),
    ).rejects.toMatchObject(unreviewed);
    expect((await stored(agent.id)).isActive).toBe(false);

    const saved = await agentsService.updateAgent(
      workspaceId,
      agent.id,
      { isActive: true },
      ack,
    );
    expect(saved.isActive).toBe(true);
  });

  it("lets narrowing, pausing and saving a resumed-unchanged agent through without one", async () => {
    const agent = await flagged({ scopes: ["logs:read", "mail:read"] });

    const narrowed = await agentsService.updateAgent(workspaceId, agent.id, {
      scopes: ["logs:read"],
    });
    const paused = await agentsService.updateAgent(workspaceId, agent.id, {
      isActive: false,
    });
    const same = await agentsService.updateAgent(
      workspaceId,
      agent.id,
      dialogPayload(await agentsService.getAgent(workspaceId, agent.id)),
    );

    expect(narrowed.scopes).toEqual(["logs:read"]);
    expect(paused.isActive).toBe(false);
    expect(same.changedFields).toEqual([]);
  });

  it("refuses an acknowledgement once the flag is gone or belongs to another edit", async () => {
    const cleared = await flagged({ pending: false });

    await expect(
      agentsService.updateAgent(
        workspaceId,
        cleared.id,
        { scopes: ["logs:read", "mail:read"] },
        ack,
      ),
    ).rejects.toMatchObject(unreviewed);
    expect((await stored(cleared.id)).scopes).toEqual(["logs:read"]);
  });

  it("behaves as before when no edit is pending", async () => {
    const agent = await agentsService.createAgent(workspaceId, {
      name: `Plain ${randomUUID().slice(0, 8)}`,
      instructions: "Operator text.",
      isActive: false,
    });

    const saved = await agentsService.updateAgent(workspaceId, agent.id, {
      scopes: ["logs:read", "mail:read"],
      isActive: true,
    });

    expect(saved.scopes).toEqual(["logs:read", "mail:read"]);
    expect(saved.isActive).toBe(true);
    expect(saved.tokenPromptEdit).toBeNull();
  });

  describe("races with a token write", () => {
    const token = () => ({
      tokenId: "tok-race",
      tokenName: "race bot",
      workspaceId,
      scopes: ["agents:read", "agents:write", "logs:read"] as never[],
    });

    it("a token rewrite between the operator's read and the lock: 409, nothing written", async () => {
      const agent = await agentsService.createAgent(workspaceId, {
        name: `Racing ${randomUUID().slice(0, 8)}`,
        instructions: "Operator text.",
        scopes: ["logs:read"],
      });

      await expect(
        agentsService.updateAgent(
          workspaceId,
          agent.id,
          { maxSteps: 3, scopes: ["logs:read", "mail:read"] },
          {
            seam: {
              afterRead: async () => {
                await updateAgentAsToken(
                  token(),
                  agent.id,
                  { instructions: "Rewritten by a token." },
                  "mcp",
                );
              },
            },
          },
        ),
      ).rejects.toMatchObject(unreviewed);

      const row = await stored(agent.id);
      expect(row.maxSteps).toBe(8);
      expect(row.scopes).toEqual(["logs:read"]);
      expect(row.tokenPromptEditPending).toBe(true);
    });

    it("a token write during the operator's transaction fails its guard, retries and then lands", async () => {
      const agent = await agentsService.createAgent(workspaceId, {
        name: `Racing ${randomUUID().slice(0, 8)}`,
        instructions: "Operator text.",
        scopes: ["logs:read"],
      });
      const attempts: number[] = [];
      let tokenWrite: Promise<unknown> | undefined;

      await agentsService.updateAgent(
        workspaceId,
        agent.id,
        { maxSteps: 3 },
        {
          seam: {
            afterLock: async () => {
              tokenWrite = updateAgentAsToken(
                token(),
                agent.id,
                { description: "Written during the transaction" },
                "mcp",
                {
                  now: () => new Date(),
                  afterGuardRead: (attempt) => {
                    attempts.push(attempt);
                  },
                },
              );
              await vi.waitFor(() => expect(attempts).toEqual([0]));
              await new Promise((resolve) => setTimeout(resolve, 250));
            },
          },
        },
      );

      await tokenWrite;
      expect(attempts).toEqual([0, 1]);
      const row = await stored(agent.id);
      expect(row.maxSteps).toBe(3);
      expect(row.description).toBe("Written during the transaction");
    });
  });
});

describe("markTokenEditReviewed", () => {
  const EDIT_AT = new Date("2026-12-14T09:00:00.000Z");

  async function flagged(pending = true) {
    const agent = await makeAgent(
      workspaceId,
      `Review ${randomUUID().slice(0, 8)}`,
    );
    await db.agent.update({
      where: { id: agent.id },
      data: {
        tokenPromptEditAt: EDIT_AT,
        tokenPromptEditTokenId: "tok-1",
        tokenPromptEditPending: pending,
      },
    });
    return agent;
  }

  it("clears the flag for the edit that was shown and keeps the history", async () => {
    const agent = await flagged();

    const reviewed = await agentsService.markTokenEditReviewed(
      workspaceId,
      agent.id,
      EDIT_AT,
    );

    expect(reviewed.tokenPromptEdit).toEqual({
      tokenId: "tok-1",
      at: EDIT_AT,
      pending: false,
    });
  });

  it("refuses a stale date, a cleared flag and a repeat, changing nothing", async () => {
    const agent = await flagged();

    await expect(
      agentsService.markTokenEditReviewed(
        workspaceId,
        agent.id,
        new Date("2026-12-14T08:00:00.000Z"),
      ),
    ).rejects.toMatchObject({ code: "AGENT_TOKEN_EDIT_UNREVIEWED" });
    expect(
      (await db.agent.findUniqueOrThrow({ where: { id: agent.id } }))
        .tokenPromptEditPending,
    ).toBe(true);

    await agentsService.markTokenEditReviewed(workspaceId, agent.id, EDIT_AT);
    await expect(
      agentsService.markTokenEditReviewed(workspaceId, agent.id, EDIT_AT),
    ).rejects.toMatchObject({ code: "AGENT_TOKEN_EDIT_UNREVIEWED" });
    const none = await flagged(false);
    await expect(
      agentsService.markTokenEditReviewed(workspaceId, none.id, EDIT_AT),
    ).rejects.toMatchObject({ code: "AGENT_TOKEN_EDIT_UNREVIEWED" });
  });

  it("answers not found for another workspace's agent", async () => {
    const foreign = await makeAgent(otherWorkspaceId, "Theirs");

    await expect(
      agentsService.markTokenEditReviewed(workspaceId, foreign.id, EDIT_AT),
    ).rejects.toBeInstanceOf(agentsService.AgentNotFoundError);
  });
});
