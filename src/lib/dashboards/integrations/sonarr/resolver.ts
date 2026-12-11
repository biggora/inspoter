import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import type { SonarrConfig } from "@/lib/dashboards/integrations/sonarr/schema";
import type { SonarrPayload } from "@/lib/dashboards/integrations/sonarr/types";
import { resolveServarr } from "@/lib/dashboards/integrations/servarr/resolver";

// Turns a connection and a widget config into the Sonarr tile's payload, through
// the shared Servarr resolver. Server-only.
export async function resolve(
  client: ConnectionClient,
  config: SonarrConfig,
): Promise<SonarrPayload> {
  return resolveServarr("sonarr", client, config);
}
