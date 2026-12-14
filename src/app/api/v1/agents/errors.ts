import type { NextResponse } from "next/server";
import { apiNotFound } from "@/lib/api/token-auth";
import { AgentNotFoundError } from "@/lib/services/agents";
import { McpServerNotFoundError } from "@/lib/services/mcp-servers";

// Error mapper for the assistant-configuration reads under /api/v1 (agents,
// mcp-servers, app-connections), answering in the `{ error: { code, message } }`
// envelope token-auth.ts uses. A foreign-workspace id raises the same error as
// a missing one, so it is a 404 either way. Anything unrecognized is rethrown
// for the platform 500 handler, as the other v1 families do.
export function mapAgentConfigError(error: unknown): NextResponse {
  if (error instanceof AgentNotFoundError) return apiNotFound("Agent");
  if (error instanceof McpServerNotFoundError) {
    return apiNotFound("MCP server");
  }
  throw error;
}
