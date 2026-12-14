import { notFound } from "next/navigation";
import { requireWorkspaceBySlug } from "@/lib/auth/dal";
import {
  AgentNotFoundError,
  getAgent,
  withTokenName,
} from "@/lib/services/agents";
import * as appConnectionsService from "@/lib/services/app-connections";
import * as mcpServersService from "@/lib/services/mcp-servers";
import * as skillsService from "@/lib/services/skills";
import * as schedulesService from "@/lib/services/agent-schedules";
import { AgentDetailView } from "@/components/agents/agent-detail-view";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ workspace: string; id: string }>;
}

export default async function AgentPage({ params }: PageProps) {
  const { workspace } = await requireWorkspaceBySlug((await params).workspace);
  const { id } = await params;

  // The whole skill catalogue rides along: the detail page's attach control
  // needs the names of the skills that are NOT attached, and the workspace cap
  // is 200 rows of three short columns.
  const [agent, skills, schedules, connections, mcpServers] = await Promise.all(
    [
      getAgent(workspace.id, id)
        .then((found) => withTokenName(workspace.id, found))
        .catch((error) => {
          if (error instanceof AgentNotFoundError) return null;
          throw error;
        }),
      skillsService.listSkills(workspace.id),
      schedulesService.listSchedules(workspace.id, id),
      appConnectionsService.list(workspace.id),
      mcpServersService.listOptions(workspace.id),
    ],
  );
  if (!agent) notFound();

  // Only what the access card shows; the summary's other fields stay on the
  // server.
  const appConnections = connections.map(({ id, app, label, agentAccess }) => ({
    id,
    app,
    label,
    agentAccess,
  }));

  return (
    <AgentDetailView
      agent={agent}
      skills={skills}
      schedules={schedules}
      appConnections={appConnections}
      mcpServers={mcpServers}
    />
  );
}
