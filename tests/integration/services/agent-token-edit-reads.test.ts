import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { listAgentsEditedByToken } from "@/lib/services/activity";
import * as agentsService from "@/lib/services/agents";

// The two reads the token dialogs and the agent card need (FR-AGT-007):
// the agents a token wrote, and the token's name next to a pending edit.

let workspaceId: string;
let otherWorkspaceId: string;

async function makeWorkspace(prefix: string): Promise<string> {
  const workspace = await db.workspace.create({
    data: {
      name: "Token edit reads",
      slug: `${prefix}-${randomUUID()}`,
      updatedAt: new Date(),
    },
  });
  return workspace.id;
}

async function makeToken(workspace: string, name: string, revoked = false) {
  const suffix = randomUUID();
  return db.webhookToken.create({
    data: {
      workspaceId: workspace,
      name,
      tokenHash: `hash-${suffix}`,
      tokenPrefix: suffix.slice(0, 8),
      revokedAt: revoked ? new Date() : null,
    },
  });
}

function journal(
  workspace: string,
  tokenId: string,
  action: string,
  entityId: string | null,
  entityType = "agent",
) {
  return db.activity.create({
    data: {
      workspaceId: workspace,
      operatorId: tokenId,
      operatorName: "token",
      action,
      entityType,
      entityId,
    },
  });
}

beforeAll(async () => {
  workspaceId = await makeWorkspace("tok-edit-a");
  otherWorkspaceId = await makeWorkspace("tok-edit-b");
});

afterAll(async () => {
  for (const id of [workspaceId, otherWorkspaceId]) {
    if (id) await db.workspace.delete({ where: { id } }).catch(() => {});
  }
});

describe("listAgentsEditedByToken", () => {
  it("lists the live agents the token created or updated, once each and by name", async () => {
    const token = await makeToken(workspaceId, "Writer");
    const created = await agentsService.createAgent(workspaceId, {
      name: "Zeta digest",
      instructions: "Do.",
    });
    const updated = await agentsService.createAgent(workspaceId, {
      name: "Alpha digest",
      instructions: "Do.",
    });
    await journal(workspaceId, token.id, "create", created.id);
    await journal(workspaceId, token.id, "update", updated.id);
    await journal(workspaceId, token.id, "update", updated.id);

    expect(await listAgentsEditedByToken(workspaceId, token.id)).toEqual([
      { id: updated.id, name: "Alpha digest" },
      { id: created.id, name: "Zeta digest" },
    ]);
  });

  it("keeps an agent when the token journals many rows for another one (SEC-C2R-003)", async () => {
    const token = await makeToken(workspaceId, "Noisy");
    const quiet = await agentsService.createAgent(workspaceId, {
      name: "Quiet agent",
      instructions: "Do.",
    });
    const noisy = await agentsService.createAgent(workspaceId, {
      name: "Noisy agent",
      instructions: "Do.",
    });
    await journal(workspaceId, token.id, "update", quiet.id);
    await db.activity.createMany({
      data: Array.from({ length: 600 }, () => ({
        workspaceId,
        operatorId: token.id,
        operatorName: "token",
        action: "update",
        entityType: "agent",
        entityId: noisy.id,
      })),
    });

    expect(await listAgentsEditedByToken(workspaceId, token.id)).toEqual([
      { id: noisy.id, name: "Noisy agent" },
      { id: quiet.id, name: "Quiet agent" },
    ]);
  });

  it("leaves out deleted agents, other actions, other entity types and other tokens", async () => {
    const token = await makeToken(workspaceId, "Narrow");
    const other = await makeToken(workspaceId, "Other");
    const gone = await agentsService.createAgent(workspaceId, {
      name: "Gone agent",
      instructions: "Do.",
    });
    const read = await agentsService.createAgent(workspaceId, {
      name: "Read only agent",
      instructions: "Do.",
    });
    const foreign = await agentsService.createAgent(workspaceId, {
      name: "Other token agent",
      instructions: "Do.",
    });
    await journal(workspaceId, token.id, "create", gone.id);
    await db.agent.delete({ where: { id: gone.id } });
    await journal(workspaceId, token.id, "read", read.id);
    await journal(workspaceId, token.id, "update", read.id, "webhook_token");
    await journal(workspaceId, other.id, "update", foreign.id);
    await journal(workspaceId, token.id, "update", null);

    expect(await listAgentsEditedByToken(workspaceId, token.id)).toEqual([]);
  });

  it("does not cross workspaces, even for the same token id", async () => {
    const token = await makeToken(workspaceId, "Isolated");
    const mine = await agentsService.createAgent(workspaceId, {
      name: "Mine agent",
      instructions: "Do.",
    });
    const theirs = await agentsService.createAgent(otherWorkspaceId, {
      name: "Theirs agent",
      instructions: "Do.",
    });
    await journal(workspaceId, token.id, "update", mine.id);
    // A row written under the other workspace for the same operator id, and a
    // journal row in this workspace that points at the other one's agent.
    await journal(otherWorkspaceId, token.id, "update", theirs.id);
    await journal(workspaceId, token.id, "update", theirs.id);

    expect(await listAgentsEditedByToken(workspaceId, token.id)).toEqual([
      { id: mine.id, name: "Mine agent" },
    ]);
    expect(await listAgentsEditedByToken(otherWorkspaceId, token.id)).toEqual([
      { id: theirs.id, name: "Theirs agent" },
    ]);
  });

  it("still resolves a revoked token's agents", async () => {
    const token = await makeToken(workspaceId, "Revoked writer", true);
    const agent = await agentsService.createAgent(workspaceId, {
      name: "Survivor agent",
      instructions: "Do.",
    });
    await journal(workspaceId, token.id, "update", agent.id);

    expect(await listAgentsEditedByToken(workspaceId, token.id)).toEqual([
      { id: agent.id, name: "Survivor agent" },
    ]);
  });
});

describe("withTokenName", () => {
  async function flagAgent(name: string, tokenId: string | null) {
    const agent = await agentsService.createAgent(workspaceId, {
      name,
      instructions: "Do.",
    });
    await db.agent.update({
      where: { id: agent.id },
      data: {
        tokenPromptEditAt: new Date("2026-12-01T10:00:00.000Z"),
        tokenPromptEditTokenId: tokenId,
        tokenPromptEditPending: true,
      },
    });
    return agentsService.getAgent(workspaceId, agent.id);
  }

  it("leaves the shared reads without a token name", async () => {
    const token = await makeToken(workspaceId, "Plain reads");
    const agent = await flagAgent("Plain reads agent", token.id);

    expect(agent.tokenPromptEdit).not.toHaveProperty("tokenName");
    const listed = (await agentsService.listAgents(workspaceId)).find(
      (item) => item.id === agent.id,
    );
    expect(listed?.tokenPromptEdit).not.toHaveProperty("tokenName");
  });

  it("names a revoked token", async () => {
    const token = await makeToken(workspaceId, "Revoked namer", true);
    const agent = await flagAgent("Named by revoked", token.id);

    const named = await agentsService.withTokenName(workspaceId, agent);

    expect(named.tokenPromptEdit).toMatchObject({
      tokenId: token.id,
      pending: true,
      tokenName: "Revoked namer",
    });
  });

  it("gives null for a deleted token and for no token id", async () => {
    const gone = await flagAgent("Deleted token agent", "tok-deleted");
    const none = await flagAgent("No token id agent", null);

    expect(
      (await agentsService.withTokenName(workspaceId, gone)).tokenPromptEdit
        ?.tokenName,
    ).toBeNull();
    expect(
      (await agentsService.withTokenName(workspaceId, none)).tokenPromptEdit
        ?.tokenName,
    ).toBeNull();
  });

  it("does not resolve a token of another workspace", async () => {
    const foreignToken = await makeToken(otherWorkspaceId, "Foreign token");
    const agent = await flagAgent("Foreign token agent", foreignToken.id);

    expect(
      (await agentsService.withTokenName(workspaceId, agent)).tokenPromptEdit
        ?.tokenName,
    ).toBeNull();
  });

  it("returns an agent without an edit unchanged", async () => {
    const agent = await agentsService.createAgent(workspaceId, {
      name: "Untouched agent",
      instructions: "Do.",
    });

    expect(await agentsService.withTokenName(workspaceId, agent)).toBe(agent);
  });
});
