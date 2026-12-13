import {
  accessCoversTool,
  minAccess,
  type IntegrationSnapshot,
} from "@/lib/agents/integrations/access";
import {
  createMcpBindings,
  type BoundMcpServer,
} from "@/lib/agents/integrations/mcp/bindings";
import { createMcpSession } from "@/lib/agents/integrations/mcp/session";
import type { AgentToolBinding } from "@/lib/agents/tools";
import { getResolved } from "@/lib/services/mcp-servers";

// The external MCP tools one run is offered, resolved when it starts (plan
// section 4.c). As with the app tools, the snapshot decides which servers and
// at most what access; the live rows can only narrow that. A tool the operator
// changed after the run was queued (another hash: a rug-pull), renamed, or
// whose server was lowered below the tool's class, is dropped. Nothing widens.
//
// A skill's `toolNames` list deliberately does not filter these tools in B2: a
// skill can only name `[a-z][a-z0-9_]*` tools and the catalogue, so filtering
// would silently hide every MCP tool of any agent whose skill has a list. Their
// gates are the operator's per-tool allowlist and the agent's server grant.

/**
 * At most this many external tools per run, in snapshot order. A guard against
 * a provider's own tool limit, not a security boundary.
 */
export const MCP_TOOLS_PER_RUN_MAX = 64;

export interface McpToolset {
  bindings: AgentToolBinding[];
  /** Closes the run's connections. Never throws; always call it. */
  dispose(): Promise<void>;
}

export async function resolveMcpToolset(
  workspaceId: string,
  snapshot: Pick<IntegrationSnapshot, "mcp"> | undefined,
  options: { timeoutMs?: number } = {},
): Promise<McpToolset> {
  const stored = snapshot?.mcp ?? [];
  if (stored.length === 0) return { bindings: [], dispose: async () => {} };

  const servers: BoundMcpServer[] = [];
  const taken = new Set<string>();
  let count = 0;
  for (const server of stored) {
    if (count >= MCP_TOOLS_PER_RUN_MAX) break;
    let live;
    try {
      live = await getResolved(workspaceId, server.serverId);
    } catch {
      // The token cannot be read: none of this server's tools can be called.
      continue;
    }
    if (!live) continue;
    const access = minAccess(server.access, live.agentAccess);
    const liveByName = new Map(live.tools.map((tool) => [tool.name, tool]));
    const tools: BoundMcpServer["tools"] = [];
    for (const wanted of server.tools) {
      if (count >= MCP_TOOLS_PER_RUN_MAX) break;
      const current = liveByName.get(wanted.name);
      if (
        !current ||
        current.schemaHash !== wanted.schemaHash ||
        current.exposedName !== wanted.exposedName ||
        // Re-classed as a write since the snapshot: not what was approved.
        (wanted.access === "READ" && current.access === "WRITE") ||
        !accessCoversTool(access, wanted.access) ||
        taken.has(wanted.exposedName)
      ) {
        continue;
      }
      taken.add(wanted.exposedName);
      count += 1;
      tools.push({
        name: current.name,
        exposedName: current.exposedName,
        access: wanted.access,
        description: current.description,
        inputSchema: current.inputSchema,
        schemaHash: current.schemaHash,
      });
    }
    if (tools.length > 0) {
      servers.push({ serverId: live.id, label: live.label, tools });
    }
  }
  if (servers.length === 0) return { bindings: [], dispose: async () => {} };

  const session = createMcpSession(workspaceId, options);
  return {
    bindings: createMcpBindings({ workspaceId, servers, session }),
    dispose: () => session.dispose(),
  };
}
