import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import { appLink } from "@/lib/dashboards/integrations/core/links";
import type { AdguardConfig } from "@/lib/dashboards/integrations/adguard/schema";
import type {
  AdguardPayload,
  AdguardRange,
} from "@/lib/dashboards/integrations/adguard/types";
import {
  loadStats,
  loadStatsConfig,
  loadStatus,
} from "@/lib/dashboards/integrations/adguard/client";
import {
  looksDisabled,
  seriesOf,
  topEntries,
  totalsOf,
  type AdguardStats,
  type AdguardStatsConfig,
  type AdguardStatus,
} from "@/lib/dashboards/integrations/adguard/parse";

// Turns a connection and a widget config into the AdGuard Home tile's payload.
// Server-only. Every read goes through `client.cached()`, so several widgets on
// one connection cost one upstream call per resource; per-widget options
// (lists, limit) are applied after.

const RANGE_HOURS: Record<AdguardRange, number | null> = {
  instance: null,
  "24h": 24,
  "7d": 168,
  "30d": 720,
};

export async function resolve(
  client: ConnectionClient,
  config: AdguardConfig,
): Promise<AdguardPayload> {
  // Status first and alone: it proves the credentials with one attempt.
  const status = await loadStatus(client);
  const recentHours = RANGE_HOURS[config.range];
  const statsConfigPromise = loadStatsConfig(client);
  const [statsConfig, loaded] = await Promise.all([
    statsConfigPromise,
    recentHours === null
      ? loadStats(client, null, null)
      : statsConfigPromise.then((cfg) =>
          loadStats(client, recentHours, cfg?.intervalMs ?? null),
        ),
  ]);
  return buildPayload({
    status,
    stats: loaded.stats,
    statsConfig,
    windowFallback: loaded.fallback,
    config,
    link: appLink(client.connection),
  });
}

/** Pure: the payload from the three parsed answers and the widget's options. */
export function buildPayload({
  status,
  stats,
  statsConfig,
  windowFallback,
  config,
  link,
}: {
  status: AdguardStatus;
  stats: AdguardStats;
  statsConfig: AdguardStatsConfig | null;
  windowFallback: boolean;
  config: Pick<
    AdguardConfig,
    | "showGraph"
    | "showTopBlocked"
    | "showTopClients"
    | "showTopQueried"
    | "limit"
  >;
  link: string;
}): AdguardPayload {
  const statsEnabled = (statsConfig?.enabled ?? true) && !looksDisabled(stats);
  const totals = totalsOf(stats);
  // Each top list counts its own population: queried = allowed queries only,
  // blocked = every non-allowed result (Safe Search included), clients = all.
  const allowed = Math.max(
    0,
    totals.queries - totals.blocked - totals.safeSearchEnforced,
  );
  const blockedPopulation = totals.blocked + totals.safeSearchEnforced;

  return {
    version: status.version || null,
    protection: {
      enabled: status.protection_enabled,
      pausedForMs:
        !status.protection_enabled && status.protection_disabled_duration > 0
          ? status.protection_disabled_duration
          : null,
    },
    statsEnabled,
    window: { unit: stats.time_units, points: stats.dns_queries.length },
    windowFallback,
    totals,
    series: statsEnabled && config.showGraph ? seriesOf(stats) : null,
    topBlocked:
      statsEnabled && config.showTopBlocked
        ? topEntries(stats.top_blocked_domains, config.limit, blockedPopulation)
        : null,
    topQueried:
      statsEnabled && config.showTopQueried
        ? topEntries(stats.top_queried_domains, config.limit, allowed)
        : null,
    topClients:
      statsEnabled && config.showTopClients
        ? topEntries(stats.top_clients, config.limit, totals.queries)
        : null,
    link,
  };
}
