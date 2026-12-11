import { NextResponse, type NextRequest } from "next/server";
import { requireAuthWithWorkspaceHeader } from "@/lib/auth/dal";
import * as appConnectionsService from "@/lib/services/app-connections";
import { toErrorResponse } from "@/lib/api/errors";
import { jsonResponse } from "@/lib/api/response";

interface RouteContext {
  params: Promise<{ id: string }>;
}

// "Test connection": runs the app's probe against the saved connection and
// records the outcome on it. A failed test is a 200 with `ok: false` and a
// stable `errorCode` the UI localises — the request itself succeeded. No
// activity is recorded: it is a read-like check the operator may repeat.
export async function POST(request: NextRequest, { params }: RouteContext) {
  const authResult = await requireAuthWithWorkspaceHeader(request).catch(
    (error) => toErrorResponse(error),
  );
  if (authResult instanceof NextResponse) return authResult;
  const { workspace } = authResult;
  const { id } = await params;

  try {
    return jsonResponse(await appConnectionsService.test(workspace.id, id));
  } catch (error) {
    if (error instanceof appConnectionsService.AppConnectionNotFoundError) {
      return jsonResponse({ error: error.message }, { status: 404 });
    }
    return toErrorResponse(error, workspace.id);
  }
}
