import { jsonResult, readTool } from "@/lib/agents/integrations/apps/shared";
import { fetchMaindata } from "@/lib/dashboards/integrations/qbittorrent/client";

const TORRENTS_MAX = 20;
// The widget's key and TTL (qbittorrent/resolver.ts): one upstream call serves
// both. The login, when the connection needs one, happens inside fetchMaindata.
const MAINDATA_TTL = { successTtlMs: 15_000 };

export const qbittorrentTorrentsListTool = readTool({
  name: "qbittorrent_torrents_list",
  apps: ["QBITTORRENT"],
  description:
    "The torrents of a qBittorrent connection: up to 20, fastest downloads first, with progress (0 to 1), state, estimated seconds left and download speed in bytes per second.",
  fields: {},
  async run(client) {
    const snapshot = await client.cached(
      "maindata",
      () => fetchMaindata(client),
      MAINDATA_TTL,
    );
    const torrents = [...snapshot.torrents]
      .sort((a, b) => b.downSpeed - a.downSpeed || a.name.localeCompare(b.name))
      .slice(0, TORRENTS_MAX)
      .map((torrent) => ({
        name: torrent.name,
        progress: torrent.progress,
        state: torrent.group,
        eta: torrent.etaSeconds,
        dlspeed: torrent.downSpeed,
      }));
    return jsonResult({ total: snapshot.torrents.length, torrents });
  },
});
