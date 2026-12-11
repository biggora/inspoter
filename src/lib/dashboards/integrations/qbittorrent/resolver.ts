import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import { appLink } from "@/lib/dashboards/integrations/core/links";
import { fetchMaindata } from "@/lib/dashboards/integrations/qbittorrent/client";
import { buildPayload } from "@/lib/dashboards/integrations/qbittorrent/map";
import type { QbittorrentConfig } from "@/lib/dashboards/integrations/qbittorrent/schema";
import type { QbittorrentPayload } from "@/lib/dashboards/integrations/qbittorrent/types";

// Turns a connection and a widget config into the qBittorrent tile's payload.
// Server-only. One maindata snapshot per connection and TTL serves every
// widget on it; each widget's filter, sort and limit are applied afterwards.

/** Speeds move fast; the dashboard polls every minute, so 15 s is always fresh
 *  for a poll while still sharing one call between widgets and browsers. */
const MAINDATA_TTL_MS = 15_000;

export async function resolve(
  client: ConnectionClient,
  config: QbittorrentConfig,
): Promise<QbittorrentPayload> {
  const snapshot = await client.cached(
    "maindata",
    () => fetchMaindata(client),
    { successTtlMs: MAINDATA_TTL_MS },
  );
  return buildPayload(snapshot, config, appLink(client.connection));
}
