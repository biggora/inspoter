import { db } from "@/lib/db";
import { clampAssistantAccess } from "@/lib/agents/app-access";
import {
  minAccess,
  type IntegrationSnapshot,
} from "@/lib/agents/integrations/access";
import {
  APP_TOOL_CATALOG,
  type AppToolDefinition,
  type RunAppConnection,
} from "@/lib/agents/integrations/catalog";
import type { AgentToolBinding } from "@/lib/agents/tools";

/**
 * The app tools one run is offered, resolved when it starts.
 *
 * The snapshot decides which connections and at most what access; the live rows
 * can only narrow that (a connection deleted or lowered after the run was
 * queued loses its tools). It never widens: raising a connection afterwards
 * changes nothing for a run already created. The agent's scopes and targets are
 * deliberately not re-read — the snapshot is authoritative for them.
 */
export async function resolveIntegrationToolset(
  workspaceId: string,
  snapshot: IntegrationSnapshot,
  catalog: readonly AppToolDefinition[] = APP_TOOL_CATALOG,
): Promise<AgentToolBinding[]> {
  if (snapshot.apps.length === 0) return [];

  const live = await db.appConnection.findMany({
    where: { workspaceId, id: { in: snapshot.apps.map((app) => app.id) } },
    select: { id: true, app: true, label: true, agentAccess: true },
  });
  const liveById = new Map(live.map((row) => [row.id, row]));

  const connections: RunAppConnection[] = [];
  for (const stored of snapshot.apps) {
    const row = liveById.get(stored.id);
    if (!row) continue;
    const access = minAccess(
      stored.access,
      clampAssistantAccess(row.app, row.agentAccess),
    );
    if (access === "NONE") continue;
    connections.push({ id: row.id, app: row.app, label: row.label, access });
  }

  const bindings: AgentToolBinding[] = [];
  for (const tool of catalog) {
    const eligible = connections.filter(
      (connection) =>
        tool.apps.includes(connection.app) &&
        (tool.access === "READ" || connection.access === "WRITE"),
    );
    if (eligible.length > 0) bindings.push(tool.bind(eligible));
  }
  return bindings;
}
