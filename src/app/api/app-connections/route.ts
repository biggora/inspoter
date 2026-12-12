import { NextResponse, type NextRequest } from "next/server";
import { requireAuthWithWorkspaceHeader } from "@/lib/auth/dal";
import { createAppConnectionSchema } from "@/lib/validation/app-connections";
import { VALIDATION_MESSAGES } from "@/lib/validation/error-map";
import * as appConnectionsService from "@/lib/services/app-connections";
import { EncryptionNotConfiguredError } from "@/lib/services/credentials";
import { toErrorResponse } from "@/lib/api/errors";
import { jsonResponse } from "@/lib/api/response";
import { recordActivity } from "@/lib/services/activity";

// Saved connections to the self-hosted apps the dashboard widgets read. A
// summary carries a masked secret hint, never the secret itself.

export async function GET(request: NextRequest) {
  const authResult = await requireAuthWithWorkspaceHeader(request).catch(
    (error) => toErrorResponse(error),
  );
  if (authResult instanceof NextResponse) return authResult;
  const { workspace } = authResult;

  return jsonResponse(await appConnectionsService.list(workspace.id));
}

export async function POST(request: NextRequest) {
  const authResult = await requireAuthWithWorkspaceHeader(request).catch(
    (error) => toErrorResponse(error),
  );
  if (authResult instanceof NextResponse) return authResult;
  const { workspace, operator } = authResult;

  const body = await request.json().catch(() => null);
  const parsed = createAppConnectionSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: parsed.error.issues }, { status: 400 });
  }

  try {
    const connection = await appConnectionsService.create(
      workspace.id,
      parsed.data,
    );
    recordActivity(workspace.id, {
      operatorId: operator.id,
      operatorName: operator.username,
      action: "create",
      entityType: "app_connection",
      entityId: connection.id,
      entityLabel: connection.label,
    });
    return jsonResponse(connection, { status: 201 });
  } catch (error) {
    if (error instanceof EncryptionNotConfiguredError) {
      return jsonResponse({ error: error.message }, { status: 503 });
    }
    if (error instanceof appConnectionsService.AppConnectionAccessError) {
      return jsonResponse(
        {
          error: [
            {
              path: ["agentAccess"],
              message: VALIDATION_MESSAGES.appConnection.agentAccessTooHigh,
            },
          ],
        },
        { status: 400 },
      );
    }
    return toErrorResponse(error, workspace.id);
  }
}
