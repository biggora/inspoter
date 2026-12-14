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
  /**
   * The token's name, revoked tokens included; null once it is deleted. Only
   * withTokenName() sets it, for the dashboard card. The token-facing views
   * never carry it, so the /api/v1 and MCP agent shapes stay as pinned.
   */
  tokenName?: string | null;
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

/**
 * Adds the name of the token that wrote the pending edit, for the banner on the
 * agent card. A separate read, scoped to the workspace, so the shared
 * summary and detail reads (and the token views built on them) are unchanged.
 */
export async function withTokenName(
  workspaceId: string,
  agent: AgentDetail,
): Promise<AgentDetail> {
  const edit = agent.tokenPromptEdit;
  if (!edit) return agent;
  const token = edit.tokenId
    ? await db.webhookToken.findFirst({
        where: { id: edit.tokenId, workspaceId },
        select: { name: true },
      })
    : null;
  return {
    ...agent,
    tokenPromptEdit: { ...edit, tokenName: token?.name ?? null },
  };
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
  // The caller's transaction, when the create must commit together with its
  // own bookkeeping (the per-token cap).
  outer?: Prisma.TransactionClient,
): Promise<AgentDetail> {
  await assertConnectionsInWorkspace(workspaceId, input.appConnectionIds ?? []);
  await assertMcpServersInWorkspace(workspaceId, input.mcpServerIds ?? []);
  try {
    const run = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
      outer ? fn(outer) : db.$transaction(fn);
    const row = await run(async (tx) => {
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

// Raised when an operator write would run, widen or enable a token's unreviewed
// prompt edit without acknowledging it, when the acknowledged date is not the
// edit now on the row, or when the flag changed between the decision and the
// lock. Nothing was written. The interface reloads on it (FR-AGT-007, plan 5.f).
export class AgentTokenEditUnreviewedError extends Error {
  readonly code = "AGENT_TOKEN_EDIT_UNREVIEWED";

  constructor() {
    super(
      "A token edited this agent's instructions and an operator has not reviewed it. Review the edit and confirm again.",
    );
    this.name = "AgentTokenEditUnreviewedError";
  }
}

/**
 * The operator's side of the review flag. `seam` orders a race in tests (like
 * `runtime.now` elsewhere): production never passes it.
 */
export interface OperatorFlagActor {
  acknowledgeTokenEdit?: boolean;
  expectedTokenPromptEditAt?: Date;
  /**
   * The `tokenPromptEditAt` the dashboard form loaded, or null when it showed
   * no token edit. The write holds only while the row still has it; an omitted
   * base is "unknown" and never clears the flag.
   */
  baseTokenPromptEditAt?: Date | null;
  seam?: {
    /** After the flag state is read, before the lock is taken. */
    afterRead?: () => Promise<void> | void;
    /** Inside the transaction, right after the lock, before the write. */
    afterLock?: () => Promise<void> | void;
  };
}

export interface FlagState {
  pending: boolean;
  at: Date | null;
}

/** Reads the flag state an operator decision is made on. */
export async function readFlagState(
  workspaceId: string,
  id: string,
): Promise<FlagState> {
  const row = await db.agent.findFirst({
    where: { id, workspaceId },
    select: { tokenPromptEditPending: true, tokenPromptEditAt: true },
  });
  if (!row) throw new AgentNotFoundError();
  return { pending: row.tokenPromptEditPending, at: row.tokenPromptEditAt };
}

/**
 * The state the lock must still find: the values the operator acknowledged, or
 * the ones just read when there is no acknowledgement. An acknowledgement of
 * another date than the stored one therefore fails the lock, not just a check.
 */
export function lockExpectation(
  read: FlagState,
  actor: OperatorFlagActor | undefined,
): FlagState {
  return actor?.acknowledgeTokenEdit === true && actor.expectedTokenPromptEditAt
    ? { pending: true, at: actor.expectedTokenPromptEditAt }
    : read;
}

/**
 * The expectation of an agent update: what the form loaded when it names a
 * base, else the shared one. A base that is not the date of the edit the
 * acknowledgement names cannot be a decision on one screen: refused.
 */
function updateLockExpectation(
  read: FlagState,
  actor: OperatorFlagActor | undefined,
): FlagState {
  const shared = lockExpectation(read, actor);
  const base = actor?.baseTokenPromptEditAt;
  if (base === undefined) return shared;
  if (
    actor?.acknowledgeTokenEdit === true &&
    actor.expectedTokenPromptEditAt?.getTime() !== base?.getTime()
  ) {
    throw new AgentTokenEditUnreviewedError();
  }
  return { pending: shared.pending, at: base };
}

/**
 * First statement of every operator transaction that decides on the flag: a
 * conditional update that matches only while the flag still has the state the
 * decision was made on, and moves `updatedAt`. A token write that committed
 * first changed the flag, so this matches nothing (409). A token write that
 * starts after it waits for the commit, re-checks its `updatedAt` on the new
 * row and fails with AGENT_CHANGED, then retries against the new state.
 */
export async function lockAgentFlag(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  id: string,
  expected: FlagState,
): Promise<void> {
  const locked = await tx.agent.updateMany({
    where: {
      id,
      workspaceId,
      tokenPromptEditPending: expected.pending,
      tokenPromptEditAt: expected.at,
    },
    data: { updatedAt: new Date() },
  });
  if (locked.count === 1) return;
  const exists = await tx.agent.count({ where: { id, workspaceId } });
  throw exists === 0
    ? new AgentNotFoundError()
    : new AgentTokenEditUnreviewedError();
}

/**
 * While a token's prompt edit is unreviewed, running it with wider rights or
 * unattended needs the operator's acknowledgement. The acknowledgement is
 * checked by the lock (it carries the date), so a missing one is all that is
 * left to refuse here.
 */
export function assertAcknowledged(
  pending: boolean,
  needsAck: boolean,
  actor: OperatorFlagActor | undefined,
): void {
  // An acknowledgement is the pair: without the date it covers no edit.
  if (
    pending &&
    needsAck &&
    !(actor?.acknowledgeTokenEdit === true && actor.expectedTokenPromptEditAt)
  ) {
    throw new AgentTokenEditUnreviewedError();
  }
}

type StoredForUpdate = Prisma.AgentGetPayload<{
  select: {
    name: true;
    description: true;
    instructions: true;
    scopes: true;
    appConnectionIds: true;
    mcpServerIds: true;
    maxSteps: true;
    maxTokens: true;
    timeoutSeconds: true;
    reportOnCompletion: true;
    isActive: true;
    tokenPromptEditPending: true;
  };
}>;

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value) => b.includes(value));
}

function widens(
  next: readonly string[] | undefined,
  stored: readonly string[],
) {
  return next !== undefined && next.some((value) => !stored.includes(value));
}

// What the write really changes, against the stored row. The dashboard dialog
// sends every field every time, so the body's keys say nothing.
function changedFieldsOf(
  stored: StoredForUpdate,
  input: AgentUpdateInput,
): string[] {
  const fields: string[] = [];
  if (
    input.name !== undefined &&
    normalizeLabelDisplayName(input.name) !== stored.name
  ) {
    fields.push("name");
  }
  if (
    input.description !== undefined &&
    input.description !== (stored.description ?? "")
  ) {
    fields.push("description");
  }
  if (
    input.instructions !== undefined &&
    input.instructions !== stored.instructions
  ) {
    fields.push("instructions");
  }
  for (const key of ["scopes", "appConnectionIds", "mcpServerIds"] as const) {
    const next = input[key];
    if (next !== undefined && !sameSet(next, stored[key])) fields.push(key);
  }
  for (const key of [
    "maxSteps",
    "maxTokens",
    "timeoutSeconds",
    "reportOnCompletion",
    "isActive",
  ] as const) {
    if (input[key] !== undefined && input[key] !== stored[key]) {
      fields.push(key);
    }
  }
  return fields;
}

export type AgentUpdateResult = AgentDetail & { changedFields: string[] };

/**
 * Operator (cookie) update. Reads the flag, then in one transaction takes the
 * flag lock, re-reads the stored row and decides on it: the changed fields are
 * computed here, never taken from the body, and a flagged agent needs the
 * operator's acknowledgement to widen its scopes or targets or to resume.
 * Only changed instructions clear the flag.
 */
export async function updateAgent(
  workspaceId: string,
  id: string,
  input: AgentUpdateInput,
  actor?: OperatorFlagActor,
): Promise<AgentUpdateResult> {
  await assertConnectionsInWorkspace(workspaceId, input.appConnectionIds ?? []);
  await assertMcpServersInWorkspace(workspaceId, input.mcpServerIds ?? []);
  const read = await readFlagState(workspaceId, id);
  await actor?.seam?.afterRead?.();
  try {
    const { row, changedFields } = await db.$transaction(async (tx) => {
      await lockAgentFlag(
        tx,
        workspaceId,
        id,
        updateLockExpectation(read, actor),
      );
      await actor?.seam?.afterLock?.();
      const stored = await tx.agent.findFirstOrThrow({
        where: { id, workspaceId },
        select: {
          name: true,
          description: true,
          instructions: true,
          scopes: true,
          appConnectionIds: true,
          mcpServerIds: true,
          maxSteps: true,
          maxTokens: true,
          timeoutSeconds: true,
          reportOnCompletion: true,
          isActive: true,
          tokenPromptEditPending: true,
        },
      });
      const changed = changedFieldsOf(stored, input);
      assertAcknowledged(
        stored.tokenPromptEditPending,
        widens(input.scopes, stored.scopes) ||
          widens(input.appConnectionIds, stored.appConnectionIds) ||
          widens(input.mcpServerIds, stored.mcpServerIds) ||
          (input.isActive === true && !stored.isActive),
        actor,
      );
      const updated = await tx.agent.update({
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
          // Only changed instructions are a review, and only of the text the
          // form showed: the lock above held the row to the form's base date,
          // and a write that names no base (undefined) is never a review. The
          // date and the token stay as history.
          ...(changed.includes("instructions") &&
          stored.tokenPromptEditPending &&
          actor?.baseTokenPromptEditAt !== undefined
            ? { tokenPromptEditPending: false }
            : {}),
        },
        select: DETAIL_SELECT,
      });
      return { row: updated, changedFields: changed };
    });
    return {
      ...toDetail(row, await liveConnectionIds(workspaceId, [row])),
      changedFields,
    };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") throw new AgentNameConflictError();
      if (error.code === "P2025") throw new AgentNotFoundError();
    }
    throw error;
  }
}

/**
 * "Mark reviewed": clears the flag if it still stands for the edit the
 * operator was shown. A stale date, an already cleared flag and a race with a
 * token rewrite all match nothing and answer the same 409.
 */
export async function markTokenEditReviewed(
  workspaceId: string,
  id: string,
  expectedTokenPromptEditAt: Date,
): Promise<AgentDetail> {
  const result = await db.agent.updateMany({
    where: {
      id,
      workspaceId,
      tokenPromptEditPending: true,
      tokenPromptEditAt: expectedTokenPromptEditAt,
    },
    data: { tokenPromptEditPending: false },
  });
  if (result.count === 0) {
    const exists = await db.agent.count({ where: { id, workspaceId } });
    throw exists === 0
      ? new AgentNotFoundError()
      : new AgentTokenEditUnreviewedError();
  }
  return getAgent(workspaceId, id);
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
  client: Prisma.TransactionClient | typeof db = db,
): Promise<number> {
  if (ids.length === 0) return 0;
  return client.agent.count({ where: { workspaceId, id: { in: [...ids] } } });
}
