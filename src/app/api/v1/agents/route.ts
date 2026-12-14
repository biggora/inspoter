import { NextResponse, type NextRequest } from "next/server";
import * as agentConfig from "@/lib/services/agent-config-token";
import {
  apiJsonResponse,
  apiValidationError,
  requireApiToken,
} from "@/lib/api/token-auth";
import { mapAgentConfigError } from "@/app/api/v1/agents/errors";
import { agentTokenCreateSchema } from "@/lib/validation/agents";

// Agent-facing in-app agents. Session-cookie-free: the bearer token is the
// sole authority and carries the workspace (see src/lib/api/token-auth.ts).
// agents:read and agents:write are token-only scopes.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiToken(request, "agents:read");
  if (auth instanceof NextResponse) return auth;

  return apiJsonResponse(await agentConfig.listAgents(auth.workspaceId));
}

export async function POST(request: NextRequest) {
  const auth = await requireApiToken(request, "agents:write");
  if (auth instanceof NextResponse) return auth;

  const parsed = agentTokenCreateSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return apiValidationError(parsed.error.issues);

  try {
    return apiJsonResponse(
      await agentConfig.createAgentAsToken(auth, parsed.data, "rest"),
      { status: 201 },
    );
  } catch (error) {
    return mapAgentConfigError(error);
  }
}
