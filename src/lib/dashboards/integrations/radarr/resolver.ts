import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import type { RadarrConfig } from "@/lib/dashboards/integrations/radarr/schema";
import type { RadarrPayload } from "@/lib/dashboards/integrations/radarr/types";
import { resolveServarr } from "@/lib/dashboards/integrations/servarr/resolver";

// Turns a connection and a widget config into the Radarr tile's payload, through
// the shared Servarr resolver. Server-only.
export async function resolve(
  client: ConnectionClient,
  config: RadarrConfig,
): Promise<RadarrPayload> {
  return resolveServarr("radarr", client, config);
}
