import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import type { SonarrConfig } from "@/lib/dashboards/integrations/sonarr/schema";
import type { SonarrPayload } from "@/lib/dashboards/integrations/sonarr/types";

// Turns a connection and a widget config into the Sonarr tile's payload.
// Server-only. Everything read from the app goes through `client.cached()` so
// several widgets on one connection cost one upstream call.

/**
 * PLACEHOLDER: makes no upstream call. Replace with the real fetch(es); throw
 * IntegrationError (the client helpers already do) and the tile shows a
 * localised error card.
 */
export async function resolve(
  client: ConnectionClient,
  config: SonarrConfig,
): Promise<SonarrPayload> {
  void client;
  void config;
  return { implemented: false };
}
