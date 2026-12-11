"use client";

import { IntegrationEmptyState } from "@/components/dashboards/widgets/integrations/shared/integration-empty-state";
import type { QbittorrentPayload } from "@/lib/dashboards/integrations/qbittorrent/types";

// The qBittorrent tile. `data` is null while the widget has no connection yet.
//
// PLACEHOLDER: renders the "coming soon" state. Replace the body with the real
// tile, built from the blocks in ./shared.
export function QbittorrentWidget({
  data,
}: {
  data: QbittorrentPayload | null;
}) {
  return (
    <IntegrationEmptyState
      app="QBITTORRENT"
      reason={data === null ? "not_configured" : "not_implemented"}
    />
  );
}
