import {
  normalizeLabelDisplayName,
  normalizeLabelName,
} from "@/lib/label-normalization";
import { db } from "@/lib/db";
import {
  checkTokenDelegation,
  type DelegationRefusal,
} from "@/lib/agents/delegation";
import type { TokenScope } from "@/lib/mcp/scopes";
import * as activityService from "@/lib/services/activity";
import * as agentsService from "@/lib/services/agents";
import * as appConnectionsService from "@/lib/services/app-connections";
import { logWarn } from "@/lib/services/logs";
import { EXECUTIVE_BRIEF_AGENT_NAME } from "@/lib/services/executive-briefs";
import * as mcpServersService from "@/lib/services/mcp-servers";
import type {
  AgentTokenCreateInput,
  AgentTokenUpdateInput,
} from "@/lib/validation/agents";

// What an API token holding agents:read may see of the assistant's
// configuration (FR-AGT-007, AC-AGT-016). MCP and REST both call only these
// functions, so the two surfaces cannot drift (AC-AGT-003).
//
// Every view is projected key by key from a select-only read. Nothing here
// decrypts: a server's token and a connection's credentials are never loaded,
// and addresses, header names, usernames and masked hints are not selected.
// The same projection means a field added to the dashboard DTO or to the model
// does not reach a token until it is added here on purpose.

export type AgentView = Pick<
  agentsService.AgentSummary,
  | "id"
  | "name"
  | "description"
  | "scopes"
  | "appConnectionIds"
  | "mcpServerIds"
  | "isActive"
  | "reportOnCompletion"
  | "skillCount"
  | "lastRunAt"
  | "updatedAt"
  | "tokenPromptEdit"
>;

export type AgentDetailView = AgentView &
  Pick<
    agentsService.AgentDetail,
    | "instructions"
    | "maxSteps"
    | "maxTokens"
    | "timeoutSeconds"
    | "skills"
    | "createdAt"
  >;

export type { AppConnectionView } from "@/lib/services/app-connections";
export type {
  McpServerDetailView,
  McpServerView,
} from "@/lib/services/mcp-servers";

function toAgentView(agent: agentsService.AgentSummary): AgentView {
  return {
    id: agent.id,
    name: agent.name,
    description: agent.description,
    scopes: agent.scopes,
    appConnectionIds: agent.appConnectionIds,
    mcpServerIds: agent.mcpServerIds,
    isActive: agent.isActive,
    reportOnCompletion: agent.reportOnCompletion,
    skillCount: agent.skillCount,
    lastRunAt: agent.lastRunAt,
    updatedAt: agent.updatedAt,
    tokenPromptEdit: agent.tokenPromptEdit,
  };
}

export async function listAgents(workspaceId: string): Promise<AgentView[]> {
  return (await agentsService.listAgents(workspaceId)).map(toAgentView);
}

function toAgentDetailView(agent: agentsService.AgentDetail): AgentDetailView {
  return {
    ...toAgentView(agent),
    instructions: agent.instructions,
    maxSteps: agent.maxSteps,
    maxTokens: agent.maxTokens,
    timeoutSeconds: agent.timeoutSeconds,
    skills: agent.skills,
    createdAt: agent.createdAt,
  };
}

export async function getAgent(
  workspaceId: string,
  id: string,
): Promise<AgentDetailView> {
  return toAgentDetailView(await agentsService.getAgent(workspaceId, id));
}

export const listMcpServers = mcpServersService.listTokenViews;
export const getMcpServer = mcpServersService.getTokenView;
export const listAppConnections = appConnectionsService.listTokenViews;

// --- Writes (agents:write, FR-AGT-007, slice C2) ---
//
// MCP and REST both call createAgentAsToken and updateAgentAsToken, so the two
// surfaces cannot drift (AC-AGT-003). Order: guard -> delegation rules -> cap
// -> conditional write -> journal. Nothing here reaches a server, an app or a
// run: a token edits the stored configuration and nothing else.

export const TOKEN_AGENT_LIMIT = 20;

export type TokenSurface = "mcp" | "rest";

export interface TokenWriter {
  tokenId: string;
  tokenName: string;
  workspaceId: string;
  scopes: readonly TokenScope[];
}

/** The seam tests use to order a race; production passes nothing. */
export interface TokenWriteRuntime {
  now: () => Date;
  /** Called after the guard is read and checked, before the write. */
  afterGuardRead?: (attempt: number) => Promise<void> | void;
}

const DEFAULT_RUNTIME: TokenWriteRuntime = { now: () => new Date() };

export class AgentDelegationError extends Error {
  constructor(
    readonly code: DelegationRefusal,
    readonly missingScopes: string[],
  ) {
    super(
      // The code leads the message: an MCP client sees only the message.
      `${code}: ${
        code === "AGENT_EXCEEDS_TOKEN"
          ? `this token does not hold ${missingScopes.join(", ")}.`
          : DELEGATION_MESSAGES[code]
      }`,
    );
    this.name = "AgentDelegationError";
  }
}

const DELEGATION_MESSAGES: Record<DelegationRefusal, string> = {
  AGENTS_READ_REQUIRED: "Writing agents also needs the agents:read scope.",
  AGENTS_WRITE_REQUIRED: "This token is missing the agents:write scope.",
  AGENT_PROTECTED: "This is a system agent; a token cannot change it.",
  AGENT_EXCEEDS_TOKEN: "The agent holds scopes this token does not.",
  AGENT_SCHEDULED:
    "The agent has an active schedule: only its description can change, and it can be paused.",
  AGENT_TOKEN_EDIT_UNREVIEWED:
    "A token edit of this agent is not reviewed yet: its scopes cannot be widened until an operator marks it reviewed.",
};

// Safe to retry once: the write changed nothing.
export class AgentChangedError extends Error {
  readonly code = "AGENT_CHANGED";

  constructor() {
    super(
      "AGENT_CHANGED: the agent changed while it was being written. Read it again and retry once.",
    );
    this.name = "AgentChangedError";
  }
}

export class TokenAgentLimitError extends Error {
  readonly code = "TOKEN_AGENT_LIMIT_REACHED";

  constructor() {
    super(
      `TOKEN_AGENT_LIMIT_REACHED: this token has created ${TOKEN_AGENT_LIMIT} agents that still exist. An operator deletes one in the dashboard first.`,
    );
    this.name = "TokenAgentLimitError";
  }
}

function refuse(
  writer: TokenWriter,
  surface: TokenSurface,
  agentId: string | null,
  refusal: { reason: string; missingScopes: string[] },
): void {
  logWarn(
    writer.workspaceId,
    "agent-config-token",
    "Token write refused",
    JSON.stringify({
      tokenId: writer.tokenId,
      agentId,
      missingScopes: refusal.missingScopes,
      reason: refusal.reason,
      surface,
    }),
  );
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value) => b.includes(value));
}

// What the write really changes, compared with the stored row: the body keys
// say what the caller sent, not what differs.
function changedFields(
  guard: agentsService.AgentGuard,
  input: AgentTokenUpdateInput,
): string[] {
  const fields: string[] = [];
  if (
    input.name !== undefined &&
    normalizeLabelDisplayName(input.name) !== guard.name
  ) {
    fields.push("name");
  }
  if (
    input.description !== undefined &&
    input.description !== guard.description
  ) {
    fields.push("description");
  }
  if (
    input.instructions !== undefined &&
    input.instructions !== guard.instructions
  ) {
    fields.push("instructions");
  }
  if (input.scopes !== undefined && !sameSet(input.scopes, guard.scopes)) {
    fields.push("scopes");
  }
  for (const key of ["maxSteps", "maxTokens", "timeoutSeconds"] as const) {
    if (input[key] !== undefined && input[key] !== guard[key]) fields.push(key);
  }
  if (input.isActive !== undefined && input.isActive !== guard.isActive) {
    fields.push("isActive");
  }
  return fields;
}

// Journal entry: the token is the actor. Names of changed fields and the
// scopes that moved, never the text of the instructions (AC-AGT-004).
function journalEntry(
  writer: TokenWriter,
  surface: TokenSurface,
  action: "create" | "update",
  agent: { id: string; name: string },
  fields: string[],
  before: readonly string[],
  after: readonly string[],
): activityService.RecordActivityInput {
  return {
    operatorId: writer.tokenId,
    operatorName: writer.tokenName,
    action,
    entityType: "agent",
    entityId: agent.id,
    entityLabel: agent.name,
    details: JSON.stringify({
      via: "token",
      surface,
      fields,
      scopesAdded: after.filter((scope) => !before.includes(scope)),
      scopesRemoved: before.filter((scope) => !after.includes(scope)),
    }),
  };
}

async function journal(
  writer: TokenWriter,
  surface: TokenSurface,
  action: "create" | "update",
  agent: { id: string; name: string },
  fields: string[],
  before: readonly string[],
  after: readonly string[],
): Promise<void> {
  await activityService.recordActivity(
    writer.workspaceId,
    journalEntry(writer, surface, action, agent, fields, before, after),
  );
}

// The system agent's name belongs to the system: a token that took it would
// make the brief setup fail on the unique name later. Same normalisation as
// the unique index, same error as any other taken name.
function assertNotSystemName(name: string): void {
  if (
    normalizeLabelName(name) === normalizeLabelName(EXECUTIVE_BRIEF_AGENT_NAME)
  ) {
    throw new agentsService.AgentNameConflictError();
  }
}

export async function createAgentAsToken(
  writer: TokenWriter,
  input: AgentTokenCreateInput,
  surface: TokenSurface,
  runtime: TokenWriteRuntime = DEFAULT_RUNTIME,
): Promise<AgentDetailView> {
  const decision = checkTokenDelegation({
    operation: "create",
    tokenScopes: writer.scopes,
    scopes: input.scopes,
  });
  if (!decision.ok) {
    refuse(writer, surface, null, decision);
    throw new AgentDelegationError(decision.reason, decision.missingScopes);
  }

  assertNotSystemName(input.name);

  // Carried over by name, like the update write: a key the schema should have
  // refused (a target, reportOnCompletion, isActive) cannot reach the row even
  // if a surface forgets to parse.
  const picked: AgentTokenCreateInput = {
    name: input.name,
    instructions: input.instructions,
    ...(input.description !== undefined
      ? { description: input.description }
      : {}),
    ...(input.scopes !== undefined ? { scopes: input.scopes } : {}),
    ...(input.maxSteps !== undefined ? { maxSteps: input.maxSteps } : {}),
    ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
    ...(input.timeoutSeconds !== undefined
      ? { timeoutSeconds: input.timeoutSeconds }
      : {}),
  };
  // The cap counts the agents the journal says this token created, so the
  // count, the create and the create's journal row share one transaction under
  // a per-token lock: a parallel create waits for the row and counts it. The
  // journal can still lose a row elsewhere (best effort, as the plan says);
  // the hard ceiling is AGENT_LIMIT.
  let agent: agentsService.AgentDetail;
  try {
    agent = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`token-agent-cap:${writer.tokenId}`}))`;
      const created = await activityService.listCreatedEntityIds(
        writer.workspaceId,
        writer.tokenId,
        "agent",
        tx,
      );
      const live = await agentsService.countAgentsAmong(
        writer.workspaceId,
        created,
        tx,
      );
      if (live >= TOKEN_AGENT_LIMIT) throw new TokenAgentLimitError();

      // The flag is set on every token create: the text is the token's.
      const row = await agentsService.createAgent(
        writer.workspaceId,
        picked,
        { tokenId: writer.tokenId, at: runtime.now() },
        tx,
      );
      await activityService.recordActivityIn(
        tx,
        writer.workspaceId,
        journalEntry(
          writer,
          surface,
          "create",
          row,
          Object.keys(picked),
          [],
          row.scopes,
        ),
      );
      return row;
    });
  } catch (error) {
    if (error instanceof TokenAgentLimitError) {
      refuse(writer, surface, null, {
        reason: "TOKEN_AGENT_LIMIT_REACHED",
        missingScopes: [],
      });
    }
    throw error;
  }
  return toAgentDetailView(agent);
}

export async function updateAgentAsToken(
  writer: TokenWriter,
  agentId: string,
  input: AgentTokenUpdateInput,
  surface: TokenSurface,
  runtime: TokenWriteRuntime = DEFAULT_RUNTIME,
): Promise<AgentDetailView> {
  if (input.name !== undefined) assertNotSystemName(input.name);
  // A prompt edit makes a second pass cheap to reason about: the guard is read
  // again, every rule is checked again on the new row, and only then written.
  // A run finishing moves updatedAt, so one retry absorbs it; a second change
  // is reported, not chased.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const guard = await agentsService.getAgentGuard(
      writer.workspaceId,
      agentId,
    );
    const decision = checkTokenDelegation({
      operation: "update",
      tokenScopes: writer.scopes,
      storedScopes: guard.scopes,
      systemKey: guard.systemKey,
      nextScopes: input.scopes,
      changedKeys: Object.keys(input),
      hasActiveSchedule: guard.hasActiveSchedule,
      reviewPending: guard.tokenPromptEditPending,
    });
    if (!decision.ok) {
      refuse(writer, surface, agentId, decision);
      throw new AgentDelegationError(decision.reason, decision.missingScopes);
    }
    await runtime.afterGuardRead?.(attempt);

    const fields = changedFields(guard, input);
    // Nothing differs: no write, so updatedAt stays, the review flag is not
    // raised, and no journal row lets the token crowd out the agents it did edit.
    if (fields.length === 0) {
      return toAgentDetailView(
        await agentsService.getAgent(writer.workspaceId, agentId),
      );
    }
    const promptChanged =
      fields.includes("name") || fields.includes("instructions");
    const agent = await agentsService.updateAgentIfUnchanged(
      writer.workspaceId,
      agentId,
      guard.updatedAt,
      input,
      promptChanged
        ? { tokenId: writer.tokenId, at: runtime.now() }
        : undefined,
    );
    if (!agent) continue;

    await journal(
      writer,
      surface,
      "update",
      agent,
      fields,
      guard.scopes,
      input.scopes ?? guard.scopes,
    );
    return toAgentDetailView(agent);
  }
  throw new AgentChangedError();
}
