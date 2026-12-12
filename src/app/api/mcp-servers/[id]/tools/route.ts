import { NextResponse, type NextRequest } from "next/server";
import { requireAuthWithWorkspaceHeader } from "@/lib/auth/dal";
import { setMcpToolsSchema } from "@/lib/validation/mcp-servers";
import * as mcpServersService from "@/lib/services/mcp-servers";
import { toErrorResponse } from "@/lib/api/errors";
import { jsonResponse } from "@/lib/api/response";
import { recordActivity } from "@/lib/services/activity";

interface RouteContext {
  params: Promise<{ id: string }>;
}

// Replaces the allowlist: the tools agents may call on this server, each with
// the schemaHash the operator was shown. The default is none.
export async function PUT(request: NextRequest, { params }: RouteContext) {
  const authResult = await requireAuthWithWorkspaceHeader(request).catch(
    (error) => toErrorResponse(error),
  );
  if (authResult instanceof NextResponse) return authResult;
  const { workspace, operator } = authResult;
  const { id } = await params;

  const body = await request.json().catch(() => null);
  const parsed = setMcpToolsSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: parsed.error.issues }, { status: 400 });
  }

  try {
    const server = await mcpServersService.setEnabledTools(
      workspace.id,
      id,
      parsed.data.tools,
    );
    recordActivity(workspace.id, {
      operatorId: operator.id,
      operatorName: operator.username,
      action: "update",
      entityType: "mcp_server",
      entityId: id,
      entityLabel: server.label,
    });
    return jsonResponse(server);
  } catch (error) {
    return toErrorResponse(error, workspace.id);
  }
}
