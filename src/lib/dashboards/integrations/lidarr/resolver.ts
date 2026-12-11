import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import type { LidarrConfig } from "@/lib/dashboards/integrations/lidarr/schema";
import type { LidarrPayload } from "@/lib/dashboards/integrations/lidarr/types";
import { resolveServarr } from "@/lib/dashboards/integrations/servarr/resolver";

// Turns a connection and a widget config into the Lidarr tile's payload, through
// the shared Servarr resolver. Server-only.
export async function resolve(
  client: ConnectionClient,
  config: LidarrConfig,
): Promise<LidarrPayload> {
  return resolveServarr("lidarr", client, config);
}
