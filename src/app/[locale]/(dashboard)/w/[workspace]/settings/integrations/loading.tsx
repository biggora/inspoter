import { PageLoading } from "@/components/shell/page-loading";
import { TableSkeleton } from "@/components/ui/skeletons";

export default function IntegrationsLoading() {
  return (
    <PageLoading description actions={1}>
      <TableSkeleton rows={3} />
    </PageLoading>
  );
}
