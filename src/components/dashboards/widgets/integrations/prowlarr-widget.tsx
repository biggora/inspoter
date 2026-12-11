"use client";

import { IntegrationEmptyState } from "@/components/dashboards/widgets/integrations/shared/integration-empty-state";
import type { ProwlarrPayload } from "@/lib/dashboards/integrations/prowlarr/types";

// The Prowlarr tile. `data` is null while the widget has no connection yet.
//
// PLACEHOLDER: renders the "coming soon" state. Replace the body with the real
// tile, built from the blocks in ./shared.
export function ProwlarrWidget({ data }: { data: ProwlarrPayload | null }) {
  return (
    <IntegrationEmptyState
      app="PROWLARR"
      reason={data === null ? "not_configured" : "not_implemented"}
    />
  );
}
