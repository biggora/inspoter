import { NextResponse, type NextRequest } from "next/server";
import { requireAuthWithWorkspaceHeader } from "@/lib/auth/dal";
import * as mcpServersService from "@/lib/services/mcp-servers";
import { toErrorResponse } from "@/lib/api/errors";
import { jsonResponse } from "@/lib/api/response";

interface RouteContext {
  params: Promise<{ id: string }>;
}

// "Check / refresh tools": connects to the server and stores what it lists. A
// failed check is a 200 with `ok: false` and a stable `code` the UI localises —
// the request itself succeeded. No activity is recorded: it is a read-like
// check the operator may repeat.
export async function POST(request: NextRequest, { params }: RouteContext) {
  const authResult = await requireAuthWithWorkspaceHeader(request).catch(
    (error) => toErrorResponse(error),
  );
  if (authResult instanceof NextResponse) return authResult;
  const { workspace } = authResult;
  const { id } = await params;

  try {
    return jsonResponse(await mcpServersService.refresh(workspace.id, id));
  } catch (error) {
    return toErrorResponse(error, workspace.id);
  }
}
