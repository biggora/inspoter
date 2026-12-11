"use client";

import { IntegrationEmptyState } from "@/components/dashboards/widgets/integrations/shared/integration-empty-state";
import type { SeerrPayload } from "@/lib/dashboards/integrations/seerr/types";

// The Seerr tile. `data` is null while the widget has no connection yet.
//
// PLACEHOLDER: renders the "coming soon" state. Replace the body with the real
// tile, built from the blocks in ./shared.
export function SeerrWidget({ data }: { data: SeerrPayload | null }) {
  return (
    <IntegrationEmptyState
      app="SEERR"
      reason={data === null ? "not_configured" : "not_implemented"}
    />
  );
}
