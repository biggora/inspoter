"use client";

import { IntegrationEmptyState } from "@/components/dashboards/widgets/integrations/shared/integration-empty-state";
import type { SonarrPayload } from "@/lib/dashboards/integrations/sonarr/types";

// The Sonarr tile. `data` is null while the widget has no connection yet.
//
// PLACEHOLDER: renders the "coming soon" state. Replace the body with the real
// tile, built from the blocks in ./shared.
export function SonarrWidget({ data }: { data: SonarrPayload | null }) {
  return (
    <IntegrationEmptyState
      app="SONARR"
      reason={data === null ? "not_configured" : "not_implemented"}
    />
  );
}
