import { NextResponse, type NextRequest } from "next/server";
import * as agentConfig from "@/lib/services/agent-config-token";
import { apiJsonResponse, requireApiToken } from "@/lib/api/token-auth";
import { mapAgentConfigError } from "@/app/api/v1/agents/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ agentId: string }>;
}

export async function GET(request: NextRequest, { params }: RouteContext) {
  const auth = await requireApiToken(request, "agents:read");
  if (auth instanceof NextResponse) return auth;
  const { agentId } = await params;

  try {
    return apiJsonResponse(
      await agentConfig.getAgent(auth.workspaceId, agentId),
    );
  } catch (error) {
    return mapAgentConfigError(error);
  }
}
