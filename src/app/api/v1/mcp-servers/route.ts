import { NextResponse, type NextRequest } from "next/server";
import * as agentConfig from "@/lib/services/agent-config-token";
import { apiJsonResponse, requireApiToken } from "@/lib/api/token-auth";

// External MCP servers, read only and without a token, address or header name.
// Creating or changing one stays in the dashboard (FR-AGT-007, D-26).

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiToken(request, "agents:read");
  if (auth instanceof NextResponse) return auth;

  return apiJsonResponse(await agentConfig.listMcpServers(auth.workspaceId));
}
