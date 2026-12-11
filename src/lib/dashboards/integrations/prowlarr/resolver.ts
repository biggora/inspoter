import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import { appLink } from "@/lib/dashboards/integrations/core/links";
import {
  loadBlockedIndexers,
  loadHealth,
  loadIndexers,
  loadIndexerStats,
  loadVersion,
  type HealthRecord,
  type IndexerStatsRecord,
} from "@/lib/dashboards/integrations/prowlarr/client";
import type { ProwlarrConfig } from "@/lib/dashboards/integrations/prowlarr/schema";
import type {
  ProwlarrHealth,
  ProwlarrHealthItem,
  ProwlarrIndexer,
  ProwlarrIndexerState,
  ProwlarrPayload,
} from "@/lib/dashboards/integrations/prowlarr/types";

// Turns a connection and a widget config into the Prowlarr tile's payload.
// Server-only. The indexer list and its block status are the widget: if either
// fails, the whole tile shows the error. Stats, health and the version are
// extras: a failure there leaves the block empty and the tile still renders.
// Every read is cached per connection, so widgets with different options on
// one connection share the upstream calls.

const HEALTH_ITEMS = 3;
const HEALTH_MESSAGE_MAX = 200;

const STATE_ORDER: Record<ProwlarrIndexerState, number> = {
  failing: 0,
  disabled: 1,
  healthy: 2,
};

/** An optional block: an app failure becomes null, a bug still throws. */
async function optional<T>(load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch (error) {
    if (error instanceof IntegrationError) return null;
    throw error;
  }
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function toHealth(records: HealthRecord[]): ProwlarrHealth {
  const items: ProwlarrHealthItem[] = records
    .filter(
      (
        record,
      ): record is HealthRecord & { type: ProwlarrHealthItem["level"] } =>
        record.type === "error" ||
        record.type === "warning" ||
        record.type === "notice",
    )
    .map((record) => ({
      level: record.type,
      message: truncate(record.message, HEALTH_MESSAGE_MAX),
    }));
  const rank = { error: 0, warning: 1, notice: 2 };
  return {
    errors: items.filter((item) => item.level === "error").length,
    warnings: items.filter((item) => item.level === "warning").length,
    items: items
      .sort((a, b) => rank[a.level] - rank[b.level])
      .slice(0, HEALTH_ITEMS),
  };
}

export async function resolve(
  client: ConnectionClient,
  config: ProwlarrConfig,
): Promise<ProwlarrPayload> {
  const [indexers, blocked, statsRows, healthRows, version] = await Promise.all(
    [
      loadIndexers(client),
      loadBlockedIndexers(client),
      config.showStats
        ? optional(() => loadIndexerStats(client, config.statsWindow))
        : Promise.resolve(null),
      config.showHealth
        ? optional(() => loadHealth(client))
        : Promise.resolve(null),
      optional(() => loadVersion(client)),
    ],
  );

  const blockedById = new Map(blocked.map((row) => [row.indexerId, row]));
  const statsById = new Map<number, IndexerStatsRecord>(
    (statsRows ?? []).map((row) => [row.indexerId, row]),
  );

  const all: ProwlarrIndexer[] = indexers.map((indexer) => {
    const block = blockedById.get(indexer.id);
    const state: ProwlarrIndexerState = !indexer.enabled
      ? "disabled"
      : block
        ? "failing"
        : "healthy";
    const stats = statsRows ? statsById.get(indexer.id) : undefined;
    return {
      id: indexer.id,
      name: indexer.name,
      state,
      protocol: indexer.protocol,
      privacy: indexer.privacy,
      disabledUntil: state === "failing" ? (block?.disabledTill ?? null) : null,
      queries: statsRows ? (stats?.queries ?? 0) : null,
      grabs: statsRows ? (stats?.grabs ?? 0) : null,
      failedQueries: statsRows ? (stats?.failedQueries ?? 0) : null,
      avgResponseMs: stats?.avgResponseMs ?? null,
    };
  });

  const count = (state: ProwlarrIndexerState) =>
    all.filter((indexer) => indexer.state === state).length;

  const matched =
    config.indexerList === "none"
      ? []
      : all
          .filter(
            (indexer) =>
              config.indexerList === "all" || indexer.state !== "healthy",
          )
          .sort(
            (a, b) =>
              STATE_ORDER[a.state] - STATE_ORDER[b.state] ||
              a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
          );

  const unavailable: ProwlarrPayload["unavailable"] = [];
  if (config.showStats && statsRows === null) unavailable.push("stats");
  if (config.showHealth && healthRows === null) unavailable.push("health");

  return {
    version,
    counts: {
      total: all.length,
      enabled: all.length - count("disabled"),
      disabled: count("disabled"),
      failing: count("failing"),
    },
    stats: statsRows
      ? {
          window: config.statsWindow,
          queries: sum(statsRows, "queries"),
          grabs: sum(statsRows, "grabs"),
          failedQueries: sum(statsRows, "failedQueries"),
          failedGrabs: sum(statsRows, "failedGrabs"),
        }
      : null,
    health: healthRows ? toHealth(healthRows) : null,
    unavailable,
    indexers: matched.slice(0, config.limit),
    indexersMatched: matched.length,
    appUrl: appLink(client.connection),
  };
}

function sum(
  rows: IndexerStatsRecord[],
  key: "queries" | "grabs" | "failedQueries" | "failedGrabs",
): number {
  return rows.reduce((total, row) => total + row[key], 0);
}
