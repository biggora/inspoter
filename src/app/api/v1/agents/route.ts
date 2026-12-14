import { NextResponse, type NextRequest } from "next/server";
import * as agentConfig from "@/lib/services/agent-config-token";
import { apiJsonResponse, requireApiToken } from "@/lib/api/token-auth";

// Agent-facing in-app agents, read only. Session-cookie-free: the bearer token
// is the sole authority and carries the workspace (see
// src/lib/api/token-auth.ts). agents:read is a token-only scope.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiToken(request, "agents:read");
  if (auth instanceof NextResponse) return auth;

  return apiJsonResponse(await agentConfig.listAgents(auth.workspaceId));
}
