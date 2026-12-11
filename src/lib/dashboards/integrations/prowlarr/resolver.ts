import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import type { ProwlarrConfig } from "@/lib/dashboards/integrations/prowlarr/schema";
import type { ProwlarrPayload } from "@/lib/dashboards/integrations/prowlarr/types";

// Turns a connection and a widget config into the Prowlarr tile's payload.
// Server-only. Everything read from the app goes through `client.cached()` so
// several widgets on one connection cost one upstream call.

/**
 * PLACEHOLDER: makes no upstream call. Replace with the real fetch(es); throw
 * IntegrationError (the client helpers already do) and the tile shows a
 * localised error card.
 */
export async function resolve(
  client: ConnectionClient,
  config: ProwlarrConfig,
): Promise<ProwlarrPayload> {
  void client;
  void config;
  return { implemented: false };
}
