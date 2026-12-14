import { NextResponse, type NextRequest } from "next/server";
import { requireAuthWithWorkspaceHeader } from "@/lib/auth/dal";
import { toErrorResponse } from "@/lib/api/errors";
import { jsonResponse } from "@/lib/api/response";
import { listAgentsEditedByToken } from "@/lib/services/activity";

interface RouteContext {
  params: Promise<{ id: string }>;
}

// The agents this token created or edited (FR-AGT-007), shown in the token's
// permissions and revoke dialogs. Session only: bearer tokens get 401.
export async function GET(request: NextRequest, { params }: RouteContext) {
  const authResult = await requireAuthWithWorkspaceHeader(request).catch(
    (error) => toErrorResponse(error),
  );
  if (authResult instanceof NextResponse) return authResult;
  const { workspace } = authResult;
  const { id } = await params;

  try {
    return jsonResponse(await listAgentsEditedByToken(workspace.id, id));
  } catch (error) {
    return toErrorResponse(error, workspace.id);
  }
}
