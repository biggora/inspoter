import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import {
  normalizeLabelDisplayName,
  normalizeLabelName,
} from "@/lib/label-normalization";
import { parseAgentScopes, type AgentScope } from "@/lib/agents/scopes";
import type {
  AgentCreateInput,
  AgentTokenUpdateInput,
  AgentUpdateInput,
} from "@/lib/validation/agents";

// Sole Prisma caller for Agent and AgentSkill. The attachment table belongs to
// this aggregate rather than to skills.ts: it is the agent's ordered list, and
// the position it carries is the order the skill bodies enter the prompt.
//
// Scopes are stored as plain strings like WebhookToken.scopes, so a value
// written by a newer deployment is dropped on read by parseScopes() instead of
// being handed to the runtime as a permission nobody recognizes.

export const AGENT_LIMIT = 100;

export class AgentNotFoundError extends Error {
  readonly code = "RESOURCE_NOT_FOUND";

  constructor() {
    super("Resource not found.");
    this.name = "AgentNotFoundError";
  }
}

export class AgentNameConflictError extends Error {
  readonly code = "AGENT_NAME_CONFLICT";

  constructor() {
    super("An agent with this name already exists.");
    this.name = "AgentNameConflictError";
  }
}

export class AgentLimitReachedError extends Error {
  readonly code = "AGENT_LIMIT_REACHED";

  constructor() {
    super("Workspace agent limit reached.");
    this.name = "AgentLimitReachedError";
  }
}

// Raised when an attachment names a skill this workspace cannot see. It is a
// plain not-found rather than a "wrong workspace" so the caller learns nothing
// about rows outside its own tenant.
export class SkillNotInWorkspaceError extends Error {
  readonly code = "RESOURCE_NOT_FOUND";

  constructor() {
    super("Resource not found.");
    this.name = "SkillNotInWorkspaceError";
  }
}

// Raised when appConnectionIds names a connection this workspace does not
// have. An unknown and a foreign id raise the same error, so the caller learns
// nothing about connections outside its own tenant.
export class AppConnectionNotInWorkspaceError extends Error {
  readonly code = "AGENT_APP_CONNECTION_NOT_FOUND";

  constructor() {
    super("An app connection does not exist in this workspace.");
    this.name = "AppConnectionNotInWorkspaceError";
  }
}

// Raised when mcpServerIds names a server this workspace does not have; same
// one-answer rule as above.
export class McpServerNotInWorkspaceError extends Error {
  readonly code = "AGENT_MCP_SERVER_NOT_FOUND";

  constructor() {
    super("An MCP server does not exist in this workspace.");
    this.name = "McpServerNotInWorkspaceError";
  }
}

export interface AgentAttachedSkill {
  id: string;
  name: string;
  description: string;
  isActive: boolean;
  position: number;
}

// The latest prompt edit made through an API token (FR-AGT-007). The three
// columns are written together by the token path, so `at` alone says whether
// there is one; `pending` is whether an operator still has to review it, and
// stays false afterwards while the date and token remain as history.
export interface AgentTokenPromptEdit {
  /** The token that wrote it; a revoked or deleted token leaves its id here. */
  tokenId: string | null;
  at: Date;
  pending: boolean;
}

export interface AgentSummary {
  id: string;
  name: string;
  description: string | null;
  scopes: AgentScope[];
  /** Target connections of the apps:* scopes, only ones that still exist. */
  appConnectionIds: string[];
  /** Target MCP servers, only ones that still exist. */
  mcpServerIds: string[];
  isActive: boolean;
  reportOnCompletion: boolean;
  skillCount: number;
  lastRunAt: Date | null;
  updatedAt: Date;
  tokenPromptEdit: AgentTokenPromptEdit | null;
}

export interface AgentDetail extends AgentSummary {
  instructions: string;
  maxSteps: number;
  maxTokens: number;
  timeoutSeconds: number;
  skills: AgentAttachedSkill[];
  createdAt: Date;
}

const SUMMARY_SELECT = {
  id: true,
  name: true,
  description: true,
  scopes: true,
  appConnectionIds: true,
  mcpServerIds: true,
  isActive: true,
  reportOnCompletion: true,
  lastRunAt: true,
  updatedAt: true,
  tokenPromptEditAt: true,
  tokenPromptEditTokenId: true,
  tokenPromptEditPending: true,
  _count: { select: { skills: true } },
} satisfies Prisma.AgentSelect;

const DETAIL_SELECT = {
  ...SUMMARY_SELECT,
  instructions: true,
  maxSteps: true,
  maxTokens: true,
  timeoutSeconds: true,
  createdAt: true,
  skills: {
    select: {
      position: true,
      skill: {
        select: { id: true, name: true, description: true, isActive: true },
      },
    },
    orderBy: [{ position: "asc" }, { skillId: "asc" }],
  },
} satisfies Prisma.AgentSelect;

const ORDER_BY = [
  { normalizedName: "asc" },
  { id: "asc" },
] satisfies Prisma.AgentOrderByWithRelationInput[];

type SummaryRow = Prisma.AgentGetPayload<{ select: typeof SUMMARY_SELECT }>;
type DetailRow = Prisma.AgentGetPayload<{ select: typeof DETAIL_SELECT }>;

interface LiveTargets {
  apps: ReadonlySet<string>;
  mcpServers: ReadonlySet<string>;
}

// Agent.appConnectionIds and Agent.mcpServerIds have no foreign key, so a
// connection deleted later (or recreated under a new id by a backup restore)
// leaves its id behind. Reads intersect with the workspace's current
// connections and servers instead of cascading, so a stale id never reaches
// the UI and is never submitted back.
async function liveConnectionIds(
  workspaceId: string,
  rows: readonly { appConnectionIds: string[]; mcpServerIds: string[] }[],
): Promise<LiveTargets> {
  const appIds = [...new Set(rows.flatMap((row) => row.appConnectionIds))];
  const mcpIds = [...new Set(rows.flatMap((row) => row.mcpServerIds))];
  const [apps, mcpServers] = await Promise.all([
    appIds.length === 0
      ? []
      : db.appConnection.findMany({
          where: { workspaceId, id: { in: appIds } },
          select: { id: true },
        }),
    mcpIds.length === 0
      ? []
      : db.mcpServerConnection.findMany({
          where: { workspaceId, id: { in: mcpIds } },
          select: { id: true },
        }),
  ]);
  return {
    apps: new Set(apps.map((connection) => connection.id)),
    mcpServers: new Set(mcpServers.map((server) => server.id)),
  };
}

async function assertMcpServersInWorkspace(
  workspaceId: string,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  const found = await db.mcpServerConnection.count({
    where: { workspaceId, id: { in: [...ids] } },
  });
  if (found !== ids.length) throw new McpServerNotInWorkspaceError();
}

async function assertConnectionsInWorkspace(
  workspaceId: string,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  const found = await db.appConnection.count({
    where: { workspaceId, id: { in: [...ids] } },
  });
  if (found !== ids.length) throw new AppConnectionNotInWorkspaceError();
}

function toSummary(row: SummaryRow, live: LiveTargets): AgentSummary {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    scopes: parseAgentScopes(row.scopes),
    appConnectionIds: row.appConnectionIds.filter((id) => live.apps.has(id)),
    mcpServerIds: row.mcpServerIds.filter((id) => live.mcpServers.has(id)),
    isActive: row.isActive,
    reportOnCompletion: row.reportOnCompletion,
    skillCount: row._count.skills,
    lastRunAt: row.lastRunAt,
    updatedAt: row.updatedAt,
    tokenPromptEdit:
      row.tokenPromptEditAt === null
        ? null
        : {
            tokenId: row.tokenPromptEditTokenId,
            at: row.tokenPromptEditAt,
            pending: row.tokenPromptEditPending,
          },
  };
}

function toDetail(row: DetailRow, live: LiveTargets): AgentDetail {
  return {
    ...toSummary(row, live),
    instructions: row.instructions,
    maxSteps: row.maxSteps,
    maxTokens: row.maxTokens,
    timeoutSeconds: row.timeoutSeconds,
    createdAt: row.createdAt,
    skills: row.skills.map((link) => ({
      id: link.skill.id,
      name: link.skill.name,
      description: link.skill.description,
      isActive: link.skill.isActive,
      position: link.position,
    })),
  };
}

export async function listAgents(workspaceId: string): Promise<AgentSummary[]> {
  const rows = await db.agent.findMany({
    where: { workspaceId },
    select: SUMMARY_SELECT,
    orderBy: ORDER_BY,
  });
  const live = await liveConnectionIds(workspaceId, rows);
  return rows.map((row) => toSummary(row, live));
}

export async function getAgent(
  workspaceId: string,
  id: string,
): Promise<AgentDetail> {
  const row = await db.agent.findFirst({
    where: { id, workspaceId },
    select: DETAIL_SELECT,
  });
  if (!row) throw new AgentNotFoundError();
  return toDetail(row, await liveConnectionIds(workspaceId, [row]));
}

/** The review flag a token write sets in the same statement (FR-AGT-007). */
export interface TokenPromptEditStamp {
  tokenId: string;
  at: Date;
}

const TOKEN_EDIT_DATA = (stamp: TokenPromptEditStamp) => ({
  tokenPromptEditAt: stamp.at,
  tokenPromptEditTokenId: stamp.tokenId,
  tokenPromptEditPending: true,
});

export async function createAgent(
  workspaceId: string,
  input: AgentCreateInput,
  tokenEdit?: TokenPromptEditStamp,
): Promise<AgentDetail> {
  await assertConnectionsInWorkspace(workspaceId, input.appConnectionIds ?? []);
  await assertMcpServersInWorkspace(workspaceId, input.mcpServerIds ?? []);
  try {
    const row = await db.$transaction(async (tx) => {
      // Best-effort cap; the unique index on (workspaceId, normalizedName)
      // remains the authoritative guard, same as kanban-labels.ts.
      const count = await tx.agent.count({ where: { workspaceId } });
      if (count >= AGENT_LIMIT) throw new AgentLimitReachedError();

      return await tx.agent.create({
        data: {
          workspaceId,
          name: normalizeLabelDisplayName(input.name),
          normalizedName: normalizeLabelName(input.name),
          description: input.description ?? null,
          instructions: input.instructions,
          scopes: input.scopes ?? [],
          appConnectionIds: input.appConnectionIds ?? [],
          mcpServerIds: input.mcpServerIds ?? [],
          ...(input.maxSteps !== undefined ? { maxSteps: input.maxSteps } : {}),
          ...(input.maxTokens !== undefined
            ? { maxTokens: input.maxTokens }
            : {}),
          ...(input.timeoutSeconds !== undefined
            ? { timeoutSeconds: input.timeoutSeconds }
            : {}),
          ...(input.reportOnCompletion !== undefined
            ? { reportOnCompletion: input.reportOnCompletion }
            : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(tokenEdit ? TOKEN_EDIT_DATA(tokenEdit) : {}),
        },
        select: DETAIL_SELECT,
      });
    });
    return toDetail(row, await liveConnectionIds(workspaceId, [row]));
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new AgentNameConflictError();
    }
    throw error;
  }
}

export async function updateAgent(
  workspaceId: string,
  id: string,
  input: AgentUpdateInput,
): Promise<AgentDetail> {
  await assertConnectionsInWorkspace(workspaceId, input.appConnectionIds ?? []);
  await assertMcpServersInWorkspace(workspaceId, input.mcpServerIds ?? []);
  try {
    const row = await db.agent.update({
      where: { id_workspaceId: { id, workspaceId } },
      data: {
        ...(input.name !== undefined
          ? {
              name: normalizeLabelDisplayName(input.name),
              normalizedName: normalizeLabelName(input.name),
            }
          : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.instructions !== undefined
          ? { instructions: input.instructions }
          : {}),
        ...(input.scopes !== undefined ? { scopes: input.scopes } : {}),
        ...(input.appConnectionIds !== undefined
          ? { appConnectionIds: input.appConnectionIds }
          : {}),
        ...(input.mcpServerIds !== undefined
          ? { mcpServerIds: input.mcpServerIds }
          : {}),
        ...(input.maxSteps !== undefined ? { maxSteps: input.maxSteps } : {}),
        ...(input.maxTokens !== undefined
          ? { maxTokens: input.maxTokens }
          : {}),
        ...(input.timeoutSeconds !== undefined
          ? { timeoutSeconds: input.timeoutSeconds }
          : {}),
        ...(input.reportOnCompletion !== undefined
          ? { reportOnCompletion: input.reportOnCompletion }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
      select: DETAIL_SELECT,
    });
    return toDetail(row, await liveConnectionIds(workspaceId, [row]));
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") throw new AgentNameConflictError();
      if (error.code === "P2025") throw new AgentNotFoundError();
    }
    throw error;
  }
}

/**
 * What the token write rules (agents/delegation.ts) decide on. `scopes` is the
 * raw stored array, unfiltered: an unknown value must refuse, not vanish.
 */
export interface AgentGuard {
  scopes: string[];
  systemKey: string | null;
  updatedAt: Date;
  /** Any AgentSchedule.isActive, whether or not the agent itself is. */
  hasActiveSchedule: boolean;
  name: string;
  description: string | null;
  instructions: string;
  maxSteps: number;
  maxTokens: number;
  timeoutSeconds: number;
  isActive: boolean;
  tokenPromptEditPending: boolean;
}

export async function getAgentGuard(
  workspaceId: string,
  id: string,
): Promise<AgentGuard> {
  const row = await db.agent.findFirst({
    where: { id, workspaceId },
    select: {
      scopes: true,
      systemKey: true,
      updatedAt: true,
      name: true,
      description: true,
      instructions: true,
      maxSteps: true,
      maxTokens: true,
      timeoutSeconds: true,
      isActive: true,
      tokenPromptEditPending: true,
      _count: { select: { schedules: { where: { isActive: true } } } },
    },
  });
  if (!row) throw new AgentNotFoundError();
  const { _count, ...rest } = row;
  return { ...rest, hasActiveSchedule: _count.schedules > 0 };
}

/**
 * Writes only if the row is still the one that was read: `updatedAt` is in the
 * `where`, and every write to an agent (a run finishing, an operator saving)
 * moves it. Returns null when the row changed or is gone, and writes nothing.
 */
export async function updateAgentIfUnchanged(
  workspaceId: string,
  id: string,
  expectedUpdatedAt: Date,
  input: AgentTokenUpdateInput,
  tokenEdit?: TokenPromptEditStamp,
): Promise<AgentDetail | null> {
  try {
    const result = await db.agent.updateMany({
      where: { id, workspaceId, updatedAt: expectedUpdatedAt },
      data: {
        ...(input.name !== undefined
          ? {
              name: normalizeLabelDisplayName(input.name),
              normalizedName: normalizeLabelName(input.name),
            }
          : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.instructions !== undefined
          ? { instructions: input.instructions }
          : {}),
        ...(input.scopes !== undefined ? { scopes: input.scopes } : {}),
        ...(input.maxSteps !== undefined ? { maxSteps: input.maxSteps } : {}),
        ...(input.maxTokens !== undefined
          ? { maxTokens: input.maxTokens }
          : {}),
        ...(input.timeoutSeconds !== undefined
          ? { timeoutSeconds: input.timeoutSeconds }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(tokenEdit ? TOKEN_EDIT_DATA(tokenEdit) : {}),
      },
    });
    if (result.count === 0) return null;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new AgentNameConflictError();
    }
    throw error;
  }
  return getAgent(workspaceId, id);
}

// Deleting an agent leaves its runs behind with agentId set to null; the run
// snapshot keeps the history readable. That is the point of the SET NULL in
// the migration, not an oversight.
export async function deleteAgent(
  workspaceId: string,
  id: string,
): Promise<void> {
  try {
    await db.agent.delete({ where: { id_workspaceId: { id, workspaceId } } });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025"
    ) {
      throw new AgentNotFoundError();
    }
    throw error;
  }
}

/**
 * Replaces the agent's whole skill list. The array order IS the injection
 * order, so replacing the set and reordering it are the same operation — two
 * endpoints would let the two drift apart.
 *
 * A skill id from another workspace simply does not resolve, and the
 * mismatched count is reported as a plain 404 rather than telling the caller
 * which id was foreign.
 */
export async function setAgentSkills(
  workspaceId: string,
  agentId: string,
  skillIds: readonly string[],
): Promise<AgentDetail> {
  const row = await db.$transaction(async (tx) => {
    const agent = await tx.agent.findFirst({
      where: { id: agentId, workspaceId },
      select: { id: true },
    });
    if (!agent) throw new AgentNotFoundError();

    if (skillIds.length > 0) {
      const found = await tx.skill.count({
        where: { workspaceId, id: { in: [...skillIds] } },
      });
      if (found !== skillIds.length) throw new SkillNotInWorkspaceError();
    }

    await tx.agentSkill.deleteMany({ where: { workspaceId, agentId } });
    if (skillIds.length > 0) {
      await tx.agentSkill.createMany({
        data: skillIds.map((skillId, position) => ({
          workspaceId,
          agentId,
          agentWorkspaceId: workspaceId,
          skillId,
          skillWorkspaceId: workspaceId,
          position,
        })),
      });
    }

    return await tx.agent.findFirstOrThrow({
      where: { id: agentId, workspaceId },
      select: DETAIL_SELECT,
    });
  });
  return toDetail(row, await liveConnectionIds(workspaceId, [row]));
}

/** How many of these ids are still agents of this workspace. */
export async function countAgentsAmong(
  workspaceId: string,
  ids: readonly string[],
): Promise<number> {
  if (ids.length === 0) return 0;
  return db.agent.count({ where: { workspaceId, id: { in: [...ids] } } });
}
