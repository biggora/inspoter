import type { NextResponse } from "next/server";
import { apiErrorResponse, apiNotFound } from "@/lib/api/token-auth";
import {
  AgentLimitReachedError,
  AgentNameConflictError,
  AgentNotFoundError,
} from "@/lib/services/agents";
import {
  AgentChangedError,
  AgentDelegationError,
  TokenAgentLimitError,
} from "@/lib/services/agent-config-token";
import { McpServerNotFoundError } from "@/lib/services/mcp-servers";

// Error mapper for the assistant-configuration routes under /api/v1 (agents,
// mcp-servers, app-connections), answering in the `{ error: { code, message } }`
// envelope token-auth.ts uses. A foreign-workspace id raises the same error as
// a missing one, so it is a 404 either way. Anything unrecognized is rethrown
// for the platform 500 handler, as the other v1 families do.
//
// Write refusals: a delegation refusal is a 403 (the token may not do this)
// except the two the caller can resolve by waiting for or asking an operator,
// which are 409 like AGENT_CHANGED (retry once) and the caps.
const CONFLICT_REFUSALS = new Set([
  "AGENT_SCHEDULED",
  "AGENT_TOKEN_EDIT_UNREVIEWED",
]);

export function mapAgentConfigError(error: unknown): NextResponse {
  if (error instanceof AgentNotFoundError) return apiNotFound("Agent");
  if (error instanceof McpServerNotFoundError) {
    return apiNotFound("MCP server");
  }
  if (error instanceof AgentDelegationError) {
    const body = apiErrorResponse(
      CONFLICT_REFUSALS.has(error.code) ? 409 : 403,
      error.code,
      error.message,
    );
    return body;
  }
  if (
    error instanceof AgentChangedError ||
    error instanceof TokenAgentLimitError ||
    error instanceof AgentNameConflictError ||
    error instanceof AgentLimitReachedError
  ) {
    return apiErrorResponse(409, error.code, error.message);
  }
  throw error;
}
