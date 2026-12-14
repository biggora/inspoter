import { parseScopes, type McpScope } from "@/lib/mcp/scopes";

// The delegation ceiling (FR-AGT-007, plan 5.b). An agent runs its instructions
// with its own scopes, so a token that edits those instructions effectively
// holds the agent's scopes. A token may therefore write an agent only when
// every scope that agent holds, before and after the write, is one the token
// holds itself.
//
// Pure on purpose: the decision and its reason are data, so the service layer
// that reads the agent and writes it (agent-config-token.ts) stays the only
// place with I/O, and every rule is testable without a database. Closed by
// default: anything this module does not recognise refuses.

export type DelegationRefusal =
  /** Rule 5: the token lacks agents:read. */
  | "AGENTS_READ_REQUIRED"
  /** The token lacks agents:write (the surfaces check it too). */
  | "AGENTS_WRITE_REQUIRED"
  /** Rule 3: the agent has a systemKey. */
  | "AGENT_PROTECTED"
  /** Rules 1 and 2: a stored or requested scope is outside the ceiling. */
  | "AGENT_EXCEEDS_TOKEN"
  /** Rule 4: an active schedule closes everything but description and pause. */
  | "AGENT_SCHEDULED"
  /** Rule 6: scopes may not widen while a token's prompt edit is unreviewed. */
  | "AGENT_TOKEN_EDIT_UNREVIEWED";

export type DelegationDecision =
  | { ok: true }
  | {
      ok: false;
      reason: DelegationRefusal;
      /** Scopes outside the ceiling; empty for every other reason. */
      missingScopes: string[];
    };

export type TokenDelegationInput =
  | {
      operation: "create";
      tokenScopes: readonly string[];
      /** Requested scopes; omitted means none. */
      scopes?: readonly string[];
    }
  | {
      operation: "update";
      tokenScopes: readonly string[];
      /** The agent's raw stored `scopes`, unfiltered. */
      storedScopes: readonly string[];
      systemKey: string | null;
      /** Requested scopes; omitted means the write leaves them alone. */
      nextScopes?: readonly string[];
      /**
       * The keys present in the request body, not only those whose value
       * differs, e.g. ["instructions", "isActive"]. `scopes` is implied by
       * `nextScopes`, so the two cannot disagree. `isActive` is allowed by
       * name for a scheduled agent: that the value is `false` is the token
       * schema's job (agentTokenUpdateSchema), not this module's.
       */
      changedKeys: readonly string[];
      /** Any AgentSchedule.isActive, whether or not the agent itself is. */
      hasActiveSchedule: boolean;
      /** Agent.tokenPromptEditPending. */
      reviewPending: boolean;
    };

// Rule 4: with an active schedule only these stay open. Anything that changes
// the prompt, the scopes or the autonomous budget would run unattended; pausing
// is the one write that can only reduce what runs.
export const SCHEDULED_AGENT_TOKEN_KEYS = ["description", "isActive"] as const;

const READ = "agents:read";
const WRITE = "agents:write";

// D = the token's scopes that an in-app agent may hold. parseScopes keeps MCP
// scopes only, so the token-only scopes (and anything unknown) never enter it.
export function delegationCeiling(tokenScopes: readonly string[]): McpScope[] {
  return parseScopes(tokenScopes);
}

function outside(
  scopes: readonly string[],
  ceiling: readonly McpScope[],
): string[] {
  return [
    ...new Set(scopes.filter((scope) => !ceiling.some((c) => c === scope))),
  ];
}

function refuse(
  reason: DelegationRefusal,
  missingScopes: string[] = [],
): DelegationDecision {
  return { ok: false, reason, missingScopes };
}

export function checkTokenDelegation(
  input: TokenDelegationInput,
): DelegationDecision {
  if (!input.tokenScopes.includes(READ)) return refuse("AGENTS_READ_REQUIRED");
  if (!input.tokenScopes.includes(WRITE))
    return refuse("AGENTS_WRITE_REQUIRED");

  const ceiling = delegationCeiling(input.tokenScopes);

  if (input.operation === "create") {
    const missing = outside(input.scopes ?? [], ceiling);
    return missing.length > 0
      ? refuse("AGENT_EXCEEDS_TOKEN", missing)
      : { ok: true };
  }

  if (input.systemKey !== null) return refuse("AGENT_PROTECTED");

  // Rule 1: the raw stored value. An unknown or agent-only entry (apps:*,
  // management:*, a value from a newer deployment) is not in D, so it refuses
  // here instead of being dropped as the dashboard's reader would.
  const stored = outside(input.storedScopes, ceiling);
  if (stored.length > 0) return refuse("AGENT_EXCEEDS_TOKEN", stored);

  // Rule 2.
  const next = outside(input.nextScopes ?? [], ceiling);
  if (next.length > 0) return refuse("AGENT_EXCEEDS_TOKEN", next);

  // Rule 4. A scopes write is a "scopes" key whether or not the caller listed it.
  const keys =
    input.nextScopes === undefined
      ? input.changedKeys
      : [...input.changedKeys, "scopes"];
  if (
    input.hasActiveSchedule &&
    keys.some(
      (key) => !(SCHEDULED_AGENT_TOKEN_KEYS as readonly string[]).includes(key),
    )
  ) {
    return refuse("AGENT_SCHEDULED");
  }

  // Rule 6: against the raw stored set, so a swap counts as widening.
  if (
    input.reviewPending &&
    input.nextScopes?.some((scope) => !input.storedScopes.includes(scope))
  ) {
    return refuse("AGENT_TOKEN_EDIT_UNREVIEWED");
  }

  return { ok: true };
}
