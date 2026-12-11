import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import type { QbittorrentConfig } from "@/lib/dashboards/integrations/qbittorrent/schema";
import type { QbittorrentPayload } from "@/lib/dashboards/integrations/qbittorrent/types";

// Turns a connection and a widget config into the qBittorrent tile's payload.
// Server-only. Everything read from the app goes through `client.cached()` so
// several widgets on one connection cost one upstream call.

/**
 * PLACEHOLDER: makes no upstream call. Replace with the real fetch(es); throw
 * IntegrationError (the client helpers already do) and the tile shows a
 * localised error card.
 */
export async function resolve(
  client: ConnectionClient,
  config: QbittorrentConfig,
): Promise<QbittorrentPayload> {
  void client;
  void config;
  return { implemented: false };
}
