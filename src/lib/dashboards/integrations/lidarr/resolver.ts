import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import type { LidarrConfig } from "@/lib/dashboards/integrations/lidarr/schema";
import type { LidarrPayload } from "@/lib/dashboards/integrations/lidarr/types";

// Turns a connection and a widget config into the Lidarr tile's payload.
// Server-only. Everything read from the app goes through `client.cached()` so
// several widgets on one connection cost one upstream call.

/**
 * PLACEHOLDER: makes no upstream call. Replace with the real fetch(es); throw
 * IntegrationError (the client helpers already do) and the tile shows a
 * localised error card.
 */
export async function resolve(
  client: ConnectionClient,
  config: LidarrConfig,
): Promise<LidarrPayload> {
  void client;
  void config;
  return { implemented: false };
}
