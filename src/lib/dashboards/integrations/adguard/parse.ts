import { z } from "zod";
import type {
  AdguardTopEntry,
  AdguardTotals,
} from "@/lib/dashboards/integrations/adguard/types";

// AdGuard Home's answers, narrowed once. Pure: no I/O, so the shapes and the
// arithmetic are tested without a network. Parsing is lenient on purpose —
// the OpenAPI schemas declare no required fields and older servers omit newer
// ones — except where a field is what makes an answer AdGuard's at all
// (`/control/status` must carry `version` and `protection_enabled`).

const count = z.number().finite().nonnegative().catch(0);
const series = z.array(z.number().finite().nonnegative().catch(0)).catch([]);
/** `[{ "<name>": count }, …]` — one key per entry. */
const topList = z.array(z.record(z.string(), z.unknown()).catch({})).catch([]);

export const statusSchema = z.object({
  version: z.string(),
  protection_enabled: z.boolean(),
  /** Remaining ms of a pause (v0.107.27+); 0 when not paused. */
  protection_disabled_duration: z.number().finite().nonnegative().catch(0),
  /** Unix ms — fractional on v1.0.1, so no `.int()`. Optional (v0.107.70+). */
  start_time: z.number().finite().optional().catch(undefined),
});
export type AdguardStatus = z.infer<typeof statusSchema>;

export const statsSchema = z.object({
  time_units: z.enum(["hours", "days"]).catch("hours"),
  num_dns_queries: count,
  num_blocked_filtering: count,
  num_replaced_safebrowsing: count,
  num_replaced_safesearch: count,
  num_replaced_parental: count,
  /** Seconds. */
  avg_processing_time: count,
  top_queried_domains: topList,
  top_blocked_domains: topList,
  top_clients: topList,
  dns_queries: series,
  blocked_filtering: series,
  replaced_safebrowsing: series,
  replaced_parental: series,
});
export type AdguardStats = z.infer<typeof statsSchema>;

export const statsConfigSchema = z.object({
  enabled: z.boolean().catch(true),
  /** Milliseconds on v1.x; a duration string ("24h", "1d") only as a fallback. */
  interval: z.union([z.number(), z.string()]).optional().catch(undefined),
});

export interface AdguardStatsConfig {
  enabled: boolean;
  intervalMs: number | null;
}

const UNIT_MS: Record<string, number> = {
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

/** "24h", "1d", "2160h0m0s" → ms; null when it does not read as a duration. */
export function parseDurationMs(value: string): number | null {
  const parts = [...value.trim().matchAll(/(\d+(?:\.\d+)?)(ms|d|h|m|s)/g)];
  if (parts.length === 0 || parts.map((p) => p[0]).join("") !== value.trim()) {
    return null;
  }
  return parts.reduce(
    (sum, [, amount, unit]) => sum + Number(amount) * UNIT_MS[unit],
    0,
  );
}

export function toStatsConfig(
  raw: z.infer<typeof statsConfigSchema>,
): AdguardStatsConfig {
  const interval = raw.interval;
  const intervalMs =
    typeof interval === "number"
      ? Number.isFinite(interval) && interval > 0
        ? interval
        : null
      : typeof interval === "string"
        ? parseDurationMs(interval)
        : null;
  return { enabled: raw.enabled, intervalMs };
}

/** Flattens `[{name: n}]`, drops junk, sorts by count (largest first). */
export function topEntries(
  list: AdguardStats["top_blocked_domains"],
  limit: number,
  population: number,
): AdguardTopEntry[] {
  const entries: { name: string; count: number }[] = [];
  for (const item of list) {
    const pairs = Object.entries(item);
    if (pairs.length !== 1) continue;
    const [name, value] = pairs[0];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      continue;
    }
    entries.push({ name, count: value });
  }
  entries.sort((a, b) => b.count - a.count);
  return entries.slice(0, limit).map((entry) => ({
    ...entry,
    share: population > 0 ? Math.min(1, entry.count / population) : null,
  }));
}

export function totalsOf(stats: AdguardStats): AdguardTotals {
  const queries = stats.num_dns_queries;
  const blocked =
    stats.num_blocked_filtering +
    stats.num_replaced_safebrowsing +
    stats.num_replaced_parental;
  return {
    queries,
    blocked,
    blockedByFilter: stats.num_blocked_filtering,
    blockedSafeBrowsing: stats.num_replaced_safebrowsing,
    blockedParental: stats.num_replaced_parental,
    safeSearchEnforced: stats.num_replaced_safesearch,
    blockedPercent:
      queries > 0 ? Math.min(100, (blocked / queries) * 100) : null,
    avgProcessingMs: queries > 0 ? stats.avg_processing_time * 1000 : null,
  };
}

/** Per bucket: all queries, and the three block kinds summed. */
export function seriesOf(stats: AdguardStats): {
  queries: number[];
  blocked: number[];
} {
  const queries = stats.dns_queries;
  const blocked = queries.map(
    (_, index) =>
      (stats.blocked_filtering[index] ?? 0) +
      (stats.replaced_safebrowsing[index] ?? 0) +
      (stats.replaced_parental[index] ?? 0),
  );
  return { queries: [...queries], blocked };
}

/**
 * Hours the response really covers. In days mode the last bucket is the
 * current, partial UTC day, so it is not counted as a whole day.
 */
export function windowHours(stats: AdguardStats): number {
  const points = stats.dns_queries.length;
  return stats.time_units === "days" ? Math.max(0, points - 1) * 24 : points;
}

/** A legacy server with statistics off answers empty day arrays. */
export function looksDisabled(stats: AdguardStats): boolean {
  return (
    stats.time_units === "days" &&
    stats.dns_queries.length === 0 &&
    stats.num_dns_queries === 0
  );
}
