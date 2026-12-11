"use client";

import { IntegrationEmptyState } from "@/components/dashboards/widgets/integrations/shared/integration-empty-state";
import type { LidarrPayload } from "@/lib/dashboards/integrations/lidarr/types";

// The Lidarr tile. `data` is null while the widget has no connection yet.
//
// PLACEHOLDER: renders the "coming soon" state. Replace the body with the real
// tile, built from the blocks in ./shared.
export function LidarrWidget({ data }: { data: LidarrPayload | null }) {
  return (
    <IntegrationEmptyState
      app="LIDARR"
      reason={data === null ? "not_configured" : "not_implemented"}
    />
  );
}
