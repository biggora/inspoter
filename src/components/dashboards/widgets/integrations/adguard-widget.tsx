"use client";

import { IntegrationEmptyState } from "@/components/dashboards/widgets/integrations/shared/integration-empty-state";
import type { AdguardPayload } from "@/lib/dashboards/integrations/adguard/types";

// The AdGuard Home tile. `data` is null while the widget has no connection yet.
//
// PLACEHOLDER: renders the "coming soon" state. Replace the body with the real
// tile, built from the blocks in ./shared.
export function AdguardWidget({ data }: { data: AdguardPayload | null }) {
  return (
    <IntegrationEmptyState
      app="ADGUARD"
      reason={data === null ? "not_configured" : "not_implemented"}
    />
  );
}
