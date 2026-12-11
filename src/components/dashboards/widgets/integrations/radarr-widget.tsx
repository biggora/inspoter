"use client";

import { IntegrationEmptyState } from "@/components/dashboards/widgets/integrations/shared/integration-empty-state";
import type { RadarrPayload } from "@/lib/dashboards/integrations/radarr/types";

// The Radarr tile. `data` is null while the widget has no connection yet.
//
// PLACEHOLDER: renders the "coming soon" state. Replace the body with the real
// tile, built from the blocks in ./shared.
export function RadarrWidget({ data }: { data: RadarrPayload | null }) {
  return (
    <IntegrationEmptyState
      app="RADARR"
      reason={data === null ? "not_configured" : "not_implemented"}
    />
  );
}
