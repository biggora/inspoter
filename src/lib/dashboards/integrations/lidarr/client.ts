import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import type { ProbeResult } from "@/lib/dashboards/integrations/core/probe";
import { probeServarr } from "@/lib/dashboards/integrations/servarr/client";

// The Lidarr API client is the shared Servarr one (servarr/client.ts). Server-only.

/**
 * The connection test: GET /api/v1/system/status with the API key. Proves
 * the address, the URL base and the key, and that the app answering is Lidarr.
 */
export async function probe(client: ConnectionClient): Promise<ProbeResult> {
  return probeServarr(client, "lidarr");
}
