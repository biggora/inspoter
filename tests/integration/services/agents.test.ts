import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
