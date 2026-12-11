import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import type { MyspeedConfig } from "@/lib/dashboards/integrations/myspeed/schema";
import type { MyspeedPayload } from "@/lib/dashboards/integrations/myspeed/types";

// Turns a connection and a widget config into the MySpeed tile's payload.
// Server-only. Everything read from the app goes through `client.cached()` so
// several widgets on one connection cost one upstream call.

/**
 * PLACEHOLDER: makes no upstream call. Replace with the real fetch(es); throw
 * IntegrationError (the client helpers already do) and the tile shows a
 * localised error card.
 */
export async function resolve(
  client: ConnectionClient,
  config: MyspeedConfig,
): Promise<MyspeedPayload> {
  void client;
  void config;
  return { implemented: false };
}
