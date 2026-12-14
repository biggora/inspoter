import { NextResponse, type NextRequest } from "next/server";
import * as agentConfig from "@/lib/services/agent-config-token";
import {
  apiJsonResponse,
  apiValidationError,
  requireApiToken,
} from "@/lib/api/token-auth";
import { agentTokenUpdateSchema } from "@/lib/validation/agents";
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

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  const auth = await requireApiToken(request, "agents:write");
  if (auth instanceof NextResponse) return auth;
  const { agentId } = await params;

  const parsed = agentTokenUpdateSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return apiValidationError(parsed.error.issues);

  try {
    return apiJsonResponse(
      await agentConfig.updateAgentAsToken(auth, agentId, parsed.data, "rest"),
    );
  } catch (error) {
    return mapAgentConfigError(error);
  }
}
