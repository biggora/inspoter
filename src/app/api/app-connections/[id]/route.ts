import { NextResponse, type NextRequest } from "next/server";
import { requireAuthWithWorkspaceHeader } from "@/lib/auth/dal";
import {
  secretFieldMessage,
  updateAppConnectionSchema,
} from "@/lib/validation/app-connections";
import { VALIDATION_MESSAGES } from "@/lib/validation/error-map";
import * as appConnectionsService from "@/lib/services/app-connections";
import { EncryptionNotConfiguredError } from "@/lib/services/credentials";
import { toErrorResponse } from "@/lib/api/errors";
import { emptyResponse, jsonResponse } from "@/lib/api/response";
import { recordActivity } from "@/lib/services/activity";

interface RouteContext {
  params: Promise<{ id: string }>;
}

// PATCH, not PUT: a secret field left out keeps its stored value, so a rename
// or a path change never asks for the API key again. Moving to another host
// does: the stored secret must not follow the address (409 APP_SECRET_REQUIRED).
export async function PATCH(request: NextRequest, { params }: RouteContext) {
  const authResult = await requireAuthWithWorkspaceHeader(request).catch(
    (error) => toErrorResponse(error),
  );
  if (authResult instanceof NextResponse) return authResult;
  const { workspace, operator } = authResult;
  const { id } = await params;

  const body = await request.json().catch(() => null);
  const parsed = updateAppConnectionSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: parsed.error.issues }, { status: 400 });
  }

  try {
    const connection = await appConnectionsService.update(
      workspace.id,
      id,
      parsed.data,
    );
    recordActivity(workspace.id, {
      operatorId: operator.id,
      operatorName: operator.username,
      action: "update",
      entityType: "app_connection",
      entityId: id,
      entityLabel: connection.label,
    });
    return jsonResponse(connection);
  } catch (error) {
    if (error instanceof EncryptionNotConfiguredError) {
      return jsonResponse({ error: error.message }, { status: 503 });
    }
    if (error instanceof appConnectionsService.AppConnectionNotFoundError) {
      return jsonResponse({ error: error.message }, { status: 404 });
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
    if (error instanceof appConnectionsService.AppConnectionSecretError) {
      return jsonResponse(
        {
          error: [
            {
              path: [error.field],
              message: secretFieldMessage(error.field, error.reason),
            },
          ],
        },
        { status: 400 },
      );
    }
    return toErrorResponse(error, workspace.id);
  }
}

export async function DELETE(request: NextRequest, { params }: RouteContext) {
  const authResult = await requireAuthWithWorkspaceHeader(request).catch(
    (error) => toErrorResponse(error),
  );
  if (authResult instanceof NextResponse) return authResult;
  const { workspace, operator } = authResult;
  const { id } = await params;

  try {
    await appConnectionsService.remove(workspace.id, id);
    recordActivity(workspace.id, {
      operatorId: operator.id,
      operatorName: operator.username,
      action: "delete",
      entityType: "app_connection",
      entityId: id,
    });
    return emptyResponse();
  } catch (error) {
    if (error instanceof appConnectionsService.AppConnectionNotFoundError) {
      return jsonResponse({ error: error.message }, { status: 404 });
    }
    return toErrorResponse(error, workspace.id);
  }
}
