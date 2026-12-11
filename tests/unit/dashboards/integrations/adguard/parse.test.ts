import { describe, expect, it } from "vitest";

import {
  looksDisabled,
  parseDurationMs,
  seriesOf,
  statsConfigSchema,
  statsSchema,
  statusSchema,
  toStatsConfig,
  topEntries,
  totalsOf,
  windowHours,
} from "@/lib/dashboards/integrations/adguard/parse";
import { buildPayload } from "@/lib/dashboards/integrations/adguard/resolver";
import {
  STATS,
  STATS_CONFIG,
  STATS_DAYS,
  STATS_EMPTY_TRAFFIC,
  STATS_LEGACY_EMPTY,
  STATS_MALFORMED,
  STATUS,
} from "./fixtures";

const ALL_ON = {
  showGraph: true,
  showTopBlocked: true,
  showTopClients: true,
  showTopQueried: true,
  limit: 20,
};

describe("AdGuard Home parsing", () => {
  it("accepts the live status shape, fractional start_time included", () => {
    const status = statusSchema.parse(STATUS);
    expect(status.start_time).toBe(STATUS.start_time);
    expect(status.protection_disabled_duration).toBe(0);
  });

  it("refuses a status without what makes it AdGuard's", () => {
    expect(statusSchema.safeParse({ dns_port: 53 }).success).toBe(false);
    expect(
      statusSchema.safeParse({ version: "v1", protection_enabled: "yes" })
        .success,
    ).toBe(false);
  });

  it("tolerates an old status without the pause field", () => {
    const { protection_disabled_duration: _omit, ...old } = STATUS;
    void _omit;
    expect(statusSchema.parse(old).protection_disabled_duration).toBe(0);
  });

  it("reads the stats-config interval as ms, a duration string as fallback", () => {
    expect(toStatsConfig(statsConfigSchema.parse(STATS_CONFIG))).toEqual({
      enabled: true,
      intervalMs: 86_400_000,
    });
    expect(
      toStatsConfig(statsConfigSchema.parse({ enabled: true, interval: "1d" }))
        .intervalMs,
    ).toBe(86_400_000);
    expect(
      toStatsConfig(statsConfigSchema.parse({ enabled: true, interval: {} })),
    ).toEqual({ enabled: true, intervalMs: null });
    expect(parseDurationMs("2160h0m0s")).toBe(2160 * 3_600_000);
    expect(parseDurationMs("soon")).toBeNull();
    expect(parseDurationMs("24h and more")).toBeNull();
  });

  it("totals: blocked is filters + Safe Browsing + Parental, percent and ms", () => {
    const totals = totalsOf(statsSchema.parse(STATS));
    expect(totals.blocked).toBe(1_540);
    expect(totals.blockedPercent).toBeCloseTo(15.4);
    expect(totals.avgProcessingMs).toBeCloseTo(7.6);
  });

  it("has no percent or average when there were no queries", () => {
    const totals = totalsOf(statsSchema.parse(STATS_EMPTY_TRAFFIC));
    expect(totals.blockedPercent).toBeNull();
    expect(totals.avgProcessingMs).toBeNull();
  });

  it("sorts top lists, drops junk entries and computes shares", () => {
    const stats = statsSchema.parse(STATS_MALFORMED);
    expect(topEntries(stats.top_blocked_domains, 5, 10)).toEqual([
      { name: "ok.example.com", count: 5, share: 0.5 },
    ]);
    expect(topEntries(stats.top_clients, 5, 10)).toEqual([]);
    expect(
      topEntries(statsSchema.parse(STATS).top_queried_domains, 2, 0),
    ).toEqual([
      { name: "mail.example.org", count: 1_200, share: null },
      { name: "news.example.com", count: 900, share: null },
    ]);
  });

  it("never throws on malformed stats", () => {
    const stats = statsSchema.parse(STATS_MALFORMED);
    expect(stats.time_units).toBe("hours");
    expect(stats.num_dns_queries).toBe(0);
    expect(stats.num_blocked_filtering).toBe(0);
    expect(stats.dns_queries).toEqual([1, 0, 3]);
    expect(seriesOf(stats)).toEqual({ queries: [1, 0, 3], blocked: [0, 0, 0] });
  });

  it("measures the window: hours mode, days mode without the partial day", () => {
    expect(windowHours(statsSchema.parse(STATS))).toBe(24);
    expect(windowHours(statsSchema.parse(STATS_DAYS))).toBe(29 * 24);
  });

  it("takes days-mode totals from the counters, not the series sum", () => {
    const payload = buildPayload({
      status: statusSchema.parse(STATUS),
      stats: statsSchema.parse(STATS_DAYS),
      statsConfig: null,
      windowFallback: false,
      config: ALL_ON,
      link: "http://dns.example",
    });
    expect(payload.window).toEqual({ unit: "days", points: 30 });
    expect(payload.totals.queries).toBe(STATS.num_dns_queries);
  });

  it("treats empty legacy day arrays as statistics off", () => {
    const stats = statsSchema.parse(STATS_LEGACY_EMPTY);
    expect(looksDisabled(stats)).toBe(true);
    expect(looksDisabled(statsSchema.parse(STATS_EMPTY_TRAFFIC))).toBe(false);
    const payload = buildPayload({
      status: statusSchema.parse(STATUS),
      stats,
      statsConfig: null,
      windowFallback: false,
      config: ALL_ON,
      link: "http://dns.example",
    });
    expect(payload.statsEnabled).toBe(false);
    expect(payload.topBlocked).toBeNull();
  });

  it("reports protection off without a pause as not paused", () => {
    const payload = buildPayload({
      status: statusSchema.parse({ ...STATUS, protection_enabled: false }),
      stats: statsSchema.parse(STATS),
      statsConfig: null,
      windowFallback: false,
      config: ALL_ON,
      link: "http://dns.example",
    });
    expect(payload.protection).toEqual({ enabled: false, pausedForMs: null });
  });
});
