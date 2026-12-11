import type { z } from "zod";
import { basicAuthHeaders } from "@/lib/dashboards/integrations/core/auth";
import type {
  ClientRequest,
  ConnectionClient,
} from "@/lib/dashboards/integrations/core/client";
import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import type { ProbeResult } from "@/lib/dashboards/integrations/core/probe";
import {
  statsConfigSchema,
  statsSchema,
  statusSchema,
  toStatsConfig,
  windowHours,
  type AdguardStats,
  type AdguardStatsConfig,
  type AdguardStatus,
} from "@/lib/dashboards/integrations/adguard/parse";

// The AdGuard Home API client: every call the widget and the "Test connection"
// button make. Server-only. GET only — InSpotter never changes AdGuard.
//
// AdGuard Home blocks the caller's IP for 15 minutes after 5 failed Basic
// attempts within a minute. So /control/status (cheap) goes first and alone:
// a wrong password costs one attempt, the failure is cached (AUTH_FAILED,
// 10 min) and latches the connection, and /control/stats is never asked.

const REQUEST_TIMEOUT_MS = 5_000;
/** Statistics settings change rarely; re-read them every few minutes. */
const STATS_CONFIG_TTL_MS = 5 * 60_000;

function get(client: ConnectionClient, request: ClientRequest) {
  return client.request({
    timeoutMs: REQUEST_TIMEOUT_MS,
    ...request,
    headers: basicAuthHeaders(client.connection.secret),
  });
}

/** Parses an answer that must be AdGuard's own; anything else is BAD_RESPONSE. */
function parseOrFail<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new IntegrationError(
      "BAD_RESPONSE",
      `The address answered, but not like AdGuard Home (${what})`,
    );
  }
  return result.data;
}

async function fetchStatus(client: ConnectionClient): Promise<AdguardStatus> {
  const response = await get(client, { path: "/control/status" });
  return parseOrFail(statusSchema, response.json(), "status");
}

export function loadStatus(client: ConnectionClient): Promise<AdguardStatus> {
  return client.cached("status", () => fetchStatus(client));
}

/** `null` on servers older than v0.107.27, which have no such endpoint. */
export function loadStatsConfig(
  client: ConnectionClient,
): Promise<AdguardStatsConfig | null> {
  return client.cached(
    "stats-config",
    async () => {
      const response = await get(client, {
        path: "/control/stats/config",
        acceptStatus: (status) =>
          (status >= 200 && status < 300) || status === 404,
      });
      if (response.status === 404) return null;
      return toStatsConfig(
        parseOrFail(statsConfigSchema, response.json(), "stats config"),
      );
    },
    { successTtlMs: STATS_CONFIG_TTL_MS },
  );
}

export interface LoadedStats {
  stats: AdguardStats;
  /** A shorter window was asked for but the server answered its own. */
  fallback: boolean;
}

/**
 * `/control/stats`, optionally narrowed with `?recent=` (v0.107.72+, a whole
 * number of hours, at most the configured interval). A range longer than the
 * interval is not sent; a 400 is retried once without it; a server that
 * ignores it is caught by comparing the window it really answered.
 */
export function loadStats(
  client: ConnectionClient,
  recentHours: number | null,
  intervalMs: number | null,
): Promise<LoadedStats> {
  const tooLong =
    recentHours !== null &&
    intervalMs !== null &&
    recentHours * 3_600_000 > intervalMs;
  const hours = tooLong ? null : recentHours;

  return client.cached(`stats:${hours ?? "all"}`, async () => {
    if (hours !== null) {
      const response = await get(client, {
        path: "/control/stats",
        query: { recent: hours * 3_600_000 },
        acceptStatus: (status) =>
          (status >= 200 && status < 300) || status === 400,
      });
      if (response.status !== 400) {
        const stats = parseOrFail(statsSchema, response.json(), "stats");
        return { stats, fallback: windowHours(stats) > hours };
      }
    }
    const response = await get(client, { path: "/control/stats" });
    return {
      stats: parseOrFail(statsSchema, response.json(), "stats"),
      fallback: recentHours !== null,
    };
  });
}

/** The connection test: one authenticated GET that also names the version. */
export async function probe(client: ConnectionClient): Promise<ProbeResult> {
  const status = await fetchStatus(client);
  return { version: status.version, authVerified: true };
}
