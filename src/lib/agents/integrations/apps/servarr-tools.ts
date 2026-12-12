import { jsonResult, readTool } from "@/lib/agents/integrations/apps/shared";
import { getQueue } from "@/lib/dashboards/integrations/servarr/client";
import { mapQueue } from "@/lib/dashboards/integrations/servarr/mappers";
import type { ServarrApp } from "@/lib/dashboards/integrations/servarr/types";

const QUEUE_ITEMS_MAX = 10;
// The widget's key and TTL (servarr/resolver.ts): one upstream call serves both.
const QUEUE_TTL = { successTtlMs: 30_000, errorTtlMs: 30_000 };

// Import-blocked and failed-import messages embed absolute paths of the host.
const PATH_PATTERN = /(?<![\w.])(?:[A-Za-z]:\\|\/)[^\s"']+/g;

export function redactPaths(text: string): string {
  return text.replace(PATH_PATTERN, "<path>");
}

export const arrQueueListTool = readTool({
  name: "arr_queue_list",
  apps: ["RADARR", "SONARR", "LIDARR"],
  description:
    "The download queue of a Radarr, Sonarr or Lidarr connection: up to 10 items, those in progress first, with state, progress and estimated completion.",
  fields: {},
  async run(client) {
    const app = client.connection.app.toLowerCase() as ServarrApp;
    const page = await client.cached(
      "queue",
      () => getQueue(client, app),
      QUEUE_TTL,
    );
    const { items } = mapQueue(app, page, QUEUE_ITEMS_MAX);
    return jsonResult({
      app,
      total: page.totalRecords ?? page.records.length,
      items: items.map((item) => ({
        title: item.title,
        code: item.code,
        subtitle: item.subtitle,
        state: item.state,
        progressPercent: item.progressPercent,
        etaAt: item.etaAt,
        message: item.message && redactPaths(item.message),
      })),
    });
  },
});
