import { requireWorkspaceBySlug } from "@/lib/auth/dal";
import { AppConnectionsView } from "@/components/settings/app-connections-view";

export const dynamic = "force-dynamic";

export default async function IntegrationsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  await requireWorkspaceBySlug((await params).workspace);
  return <AppConnectionsView />;
}
