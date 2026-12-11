"use client";

import { IntegrationEmptyState } from "@/components/dashboards/widgets/integrations/shared/integration-empty-state";
import type { MyspeedPayload } from "@/lib/dashboards/integrations/myspeed/types";

// The MySpeed tile. `data` is null while the widget has no connection yet.
//
// PLACEHOLDER: renders the "coming soon" state. Replace the body with the real
// tile, built from the blocks in ./shared.
export function MyspeedWidget({ data }: { data: MyspeedPayload | null }) {
  return (
    <IntegrationEmptyState
      app="MYSPEED"
      reason={data === null ? "not_configured" : "not_implemented"}
    />
  );
}
