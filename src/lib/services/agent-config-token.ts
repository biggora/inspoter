import * as agentsService from "@/lib/services/agents";
import * as appConnectionsService from "@/lib/services/app-connections";
import * as mcpServersService from "@/lib/services/mcp-servers";

// What an API token holding agents:read may see of the assistant's
// configuration (FR-AGT-007, AC-AGT-016). MCP and REST both call only these
// functions, so the two surfaces cannot drift (AC-AGT-003).
//
// Every view is projected key by key from a select-only read. Nothing here
// decrypts: a server's token and a connection's credentials are never loaded,
// and addresses, header names, usernames and masked hints are not selected.
// The same projection means a field added to the dashboard DTO or to the model
// does not reach a token until it is added here on purpose.

export type AgentView = Pick<
  agentsService.AgentSummary,
  | "id"
  | "name"
  | "description"
  | "scopes"
  | "appConnectionIds"
  | "mcpServerIds"
  | "isActive"
  | "reportOnCompletion"
  | "skillCount"
  | "lastRunAt"
  | "updatedAt"
  | "tokenPromptEdit"
>;

export type AgentDetailView = AgentView &
  Pick<
    agentsService.AgentDetail,
    | "instructions"
    | "maxSteps"
    | "maxTokens"
    | "timeoutSeconds"
    | "skills"
    | "createdAt"
  >;

export type { AppConnectionView } from "@/lib/services/app-connections";
export type {
  McpServerDetailView,
  McpServerView,
} from "@/lib/services/mcp-servers";

function toAgentView(agent: agentsService.AgentSummary): AgentView {
  return {
    id: agent.id,
    name: agent.name,
    description: agent.description,
    scopes: agent.scopes,
    appConnectionIds: agent.appConnectionIds,
    mcpServerIds: agent.mcpServerIds,
    isActive: agent.isActive,
    reportOnCompletion: agent.reportOnCompletion,
    skillCount: agent.skillCount,
    lastRunAt: agent.lastRunAt,
    updatedAt: agent.updatedAt,
    tokenPromptEdit: agent.tokenPromptEdit,
  };
}

export async function listAgents(workspaceId: string): Promise<AgentView[]> {
  return (await agentsService.listAgents(workspaceId)).map(toAgentView);
}

export async function getAgent(
  workspaceId: string,
  id: string,
): Promise<AgentDetailView> {
  const agent = await agentsService.getAgent(workspaceId, id);
  return {
    ...toAgentView(agent),
    instructions: agent.instructions,
    maxSteps: agent.maxSteps,
    maxTokens: agent.maxTokens,
    timeoutSeconds: agent.timeoutSeconds,
    skills: agent.skills,
    createdAt: agent.createdAt,
  };
}

export const listMcpServers = mcpServersService.listTokenViews;
export const getMcpServer = mcpServersService.getTokenView;
export const listAppConnections = appConnectionsService.listTokenViews;
