import { NextResponse, type NextRequest } from "next/server";
import { requireAuthWithWorkspaceHeader } from "@/lib/auth/dal";
import { createMcpServerSchema } from "@/lib/validation/mcp-servers";
import * as mcpServersService from "@/lib/services/mcp-servers";
import { EncryptionNotConfiguredError } from "@/lib/services/credentials";
import { toErrorResponse } from "@/lib/api/errors";
import { jsonResponse } from "@/lib/api/response";
import { recordActivity } from "@/lib/services/activity";

// Saved external MCP servers. A summary carries a masked token hint and the
// tool counts, never the token or the tool catalog (that is GET /[id]).

export async function GET(request: NextRequest) {
  const authResult = await requireAuthWithWorkspaceHeader(request).catch(
    (error) => toErrorResponse(error),
  );
  if (authResult instanceof NextResponse) return authResult;
  const { workspace } = authResult;

  return jsonResponse(await mcpServersService.list(workspace.id));
}

export async function POST(request: NextRequest) {
  const authResult = await requireAuthWithWorkspaceHeader(request).catch(
    (error) => toErrorResponse(error),
  );
  if (authResult instanceof NextResponse) return authResult;
  const { workspace, operator } = authResult;

  const body = await request.json().catch(() => null);
  const parsed = createMcpServerSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: parsed.error.issues }, { status: 400 });
  }

  try {
    const server = await mcpServersService.create(workspace.id, parsed.data);
    recordActivity(workspace.id, {
      operatorId: operator.id,
      operatorName: operator.username,
      action: "create",
      entityType: "mcp_server",
      entityId: server.id,
      entityLabel: server.label,
    });
    return jsonResponse(server, { status: 201 });
  } catch (error) {
    if (error instanceof EncryptionNotConfiguredError) {
      return jsonResponse({ error: error.message }, { status: 503 });
    }
    return toErrorResponse(error, workspace.id);
  }
}
