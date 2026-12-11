import { NextResponse, type NextRequest } from "next/server";
import { requireAuthWithWorkspaceHeader } from "@/lib/auth/dal";
import * as serversService from "@/lib/services/servers";
import { toErrorResponse } from "@/lib/api/errors";
import { emptyResponse, jsonResponse } from "@/lib/api/response";
import { recordActivity } from "@/lib/services/activity";

// Keyed by LocalServer id, unlike the sibling /[providerId]/[id] routes: the
// detail page addresses one machine, and an agent-only server has no provider
// or remote id to address it by. The static `local` segment keeps this out of
// the way of the existing [providerId] segment (Next.js allows a static
// sibling, but not a second dynamic one under a different name).
// DELETE removes an agent-only server only; provider servers answer 409.

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: RouteContext) {
  const authResult = await requireAuthWithWorkspaceHeader(request).catch(
    (error) => toErrorResponse(error),
  );
  if (authResult instanceof NextResponse) return authResult;
  const { workspace } = authResult;
  const { id } = await params;

  const server = await serversService.getComposedServerByLocalId(
    workspace.id,
    id,
  );
  if (!server) {
    return jsonResponse({ error: "Server not found" }, { status: 404 });
  }
  return jsonResponse(server);
}

export async function DELETE(request: NextRequest, { params }: RouteContext) {
  const authResult = await requireAuthWithWorkspaceHeader(request).catch(
    (error) => toErrorResponse(error),
  );
  if (authResult instanceof NextResponse) return authResult;
  const { workspace, operator } = authResult;
  const { id } = await params;

  try {
    const { name } = await serversService.deleteAgentServer(workspace.id, id);
    // The row is gone, so the label has to be passed rather than looked up.
    recordActivity(workspace.id, {
      operatorId: operator.id,
      operatorName: operator.username,
      action: "delete",
      entityType: "server",
      entityId: id,
      entityLabel: name,
    });
    return emptyResponse();
  } catch (error) {
    if (error instanceof serversService.ServerNotFoundError) {
      return jsonResponse({ error: "Server not found" }, { status: 404 });
    }
    if (error instanceof serversService.ServerNotDeletableError) {
      return jsonResponse(
        { error: error.message, code: error.code },
        { status: 409 },
      );
    }
    return toErrorResponse(error, workspace.id);
  }
}
