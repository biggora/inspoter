import { NextResponse, type NextRequest } from "next/server";
import { requireAuthWithWorkspaceHeader } from "@/lib/auth/dal";
import { agentTokenReviewSchema } from "@/lib/validation/agents";
import * as agentsService from "@/lib/services/agents";
import { toErrorResponse } from "@/lib/api/errors";
import { jsonResponse } from "@/lib/api/response";
import { recordActivity } from "@/lib/services/activity";

// "Mark reviewed" (FR-AGT-007, AC-AGT-019). Session only: it goes through
// requireAuthWithWorkspaceHeader like every dashboard route, so an API token
// alone gets 401 and cannot clear the flag it raised. The date in the body is
// the edit the operator was shown; a different one answers 409 and changes
// nothing.

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, { params }: RouteContext) {
  const authResult = await requireAuthWithWorkspaceHeader(request).catch(
    (error) => toErrorResponse(error),
  );
  if (authResult instanceof NextResponse) return authResult;
  const { operator, workspace } = authResult;
  const { id } = await params;

  const body = await request.json().catch(() => null);
  const parsed = agentTokenReviewSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: parsed.error.issues }, { status: 400 });
  }

  try {
    const agent = await agentsService.markTokenEditReviewed(
      workspace.id,
      id,
      parsed.data.expectedTokenPromptEditAt,
    );
    recordActivity(workspace.id, {
      operatorId: operator.id,
      operatorName: operator.username,
      action: "update",
      entityType: "agent",
      entityId: id,
      entityLabel: agent.name,
      details: JSON.stringify({
        via: "dashboard",
        reviewedTokenEdit: {
          tokenId: agent.tokenPromptEdit?.tokenId ?? null,
          at: parsed.data.expectedTokenPromptEditAt.toISOString(),
        },
      }),
    });
    return jsonResponse(agent);
  } catch (error) {
    return toErrorResponse(error, workspace.id);
  }
}
