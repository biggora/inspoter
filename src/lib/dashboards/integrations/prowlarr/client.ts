import { z } from "zod";
import { apiKeyHeaders } from "@/lib/dashboards/integrations/core/auth";
import type {
  ClientRequest,
  ConnectionClient,
} from "@/lib/dashboards/integrations/core/client";
import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import type { ProbeResult } from "@/lib/dashboards/integrations/core/probe";
import type { ProwlarrStatsWindow } from "@/lib/dashboards/integrations/prowlarr/types";

// The Prowlarr API client (REST /api/v1, key in the X-Api-Key header — never
// the `apikey` query, which lands in proxy logs). GET only: nothing here can
// change Prowlarr. Server-only.
//
// Each answer is narrowed to a whitelist of fields right after parsing. That
// matters for /indexer: every indexer carries `fields`, which hold the
// indexer's own credentials (tracker API keys, cookies). Zod objects drop
// unknown keys, so those never leave this module — not even into the cache.

/** ~6.3 KB per indexer decoded (measured); 8 MB is room for ~1300 of them. */
const INDEXER_MAX_BYTES = 8 * 1024 * 1024;

const TTL_CORE = { successTtlMs: 30_000 };
/** /indexerstats aggregates the whole history table (0.8–2 s live). */
const TTL_STATS = { successTtlMs: 5 * 60_000 };
const TTL_VERSION = { successTtlMs: 60 * 60_000 };

const WINDOW_MS: Record<Exclude<ProwlarrStatsWindow, "all">, number> = {
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
  "30d": 30 * 24 * 60 * 60_000,
};

const PROTOCOLS = ["torrent", "usenet"] as const;
const PRIVACIES = ["public", "semiPrivate", "private"] as const;

const statusSchema = z.object({ version: z.string().nullish() });

const indexerSchema = z.object({
  id: z.number(),
  name: z.string().nullish(),
  enable: z.boolean().nullish(),
  protocol: z.string().nullish(),
  privacy: z.string().nullish(),
});

const indexerStatusSchema = z.object({
  indexerId: z.number(),
  disabledTill: z.string().nullish(),
});

const indexerStatsSchema = z.object({
  indexers: z
    .array(
      z.object({
        indexerId: z.number(),
        numberOfQueries: z.number().nullish(),
        numberOfGrabs: z.number().nullish(),
        numberOfFailedQueries: z.number().nullish(),
        numberOfFailedGrabs: z.number().nullish(),
        averageResponseTime: z.number().nullish(),
      }),
    )
    .nullish(),
});

const healthSchema = z.object({
  type: z.string().nullish(),
  message: z.string().nullish(),
});

export interface IndexerRecord {
  id: number;
  name: string;
  enabled: boolean;
  protocol: "torrent" | "usenet" | "unknown";
  privacy: "public" | "semiPrivate" | "private" | "unknown";
}

export interface BlockedIndexer {
  indexerId: number;
  disabledTill: string | null;
}

export interface IndexerStatsRecord {
  indexerId: number;
  queries: number;
  grabs: number;
  failedQueries: number;
  failedGrabs: number;
  avgResponseMs: number | null;
}

export interface HealthRecord {
  type: string;
  message: string;
}

function oneOf<T extends string>(
  value: string | null | undefined,
  allowed: readonly T[],
): T | "unknown" {
  return allowed.includes(value as T) ? (value as T) : "unknown";
}

/** A body that is valid JSON but not the documented shape is BAD_RESPONSE. */
function narrow<T>(schema: z.ZodType<T>, body: unknown, what: string): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new IntegrationError(
      "BAD_RESPONSE",
      `Prowlarr ${what} is not the documented shape`,
    );
  }
  return parsed.data;
}

function get(client: ConnectionClient, request: ClientRequest) {
  return client.json<unknown>({
    ...request,
    headers: {
      Accept: "application/json",
      ...apiKeyHeaders(client.connection.secret),
    },
  });
}

/**
 * The connection test: /system/status requires the key (401 without it), so
 * a success proves the address and the credential. /ping must not be used:
 * behind a forward-auth proxy it answers with a redirect to the login page.
 */
export async function probe(client: ConnectionClient): Promise<ProbeResult> {
  const status = narrow(
    statusSchema,
    await get(client, { path: "/api/v1/system/status" }),
    "/system/status",
  );
  return { version: status.version ?? null, authVerified: true };
}

export function loadVersion(client: ConnectionClient): Promise<string | null> {
  return client.cached(
    "version",
    async () =>
      narrow(
        statusSchema,
        await get(client, { path: "/api/v1/system/status" }),
        "/system/status",
      ).version ?? null,
    TTL_VERSION,
  );
}

export function loadIndexers(
  client: ConnectionClient,
): Promise<IndexerRecord[]> {
  return client.cached(
    "indexers",
    async () =>
      narrow(
        z.array(indexerSchema),
        await get(client, {
          path: "/api/v1/indexer",
          maxBytes: INDEXER_MAX_BYTES,
        }),
        "/indexer",
      ).map((indexer) => ({
        id: indexer.id,
        name: indexer.name?.trim() || `#${indexer.id}`,
        enabled: indexer.enable !== false,
        protocol: oneOf(indexer.protocol, PROTOCOLS),
        privacy: oneOf(indexer.privacy, PRIVACIES),
      })),
    TTL_CORE,
  );
}

/** Only the indexers Prowlarr currently has blocked after failures. */
export function loadBlockedIndexers(
  client: ConnectionClient,
): Promise<BlockedIndexer[]> {
  return client.cached(
    "indexerstatus",
    async () =>
      narrow(
        z.array(indexerStatusSchema),
        await get(client, { path: "/api/v1/indexerstatus" }),
        "/indexerstatus",
      ).map((row) => ({
        indexerId: row.indexerId,
        disabledTill: row.disabledTill ?? null,
      })),
    TTL_CORE,
  );
}

/** The start of a stats window, or null for "all" (Prowlarr's default). */
export function windowStart(
  window: ProwlarrStatsWindow,
  now: number,
): Date | null {
  return window === "all" ? null : new Date(now - WINDOW_MS[window]);
}

export function loadIndexerStats(
  client: ConnectionClient,
  window: ProwlarrStatsWindow,
): Promise<IndexerStatsRecord[]> {
  return client.cached(
    `indexerstats:${window}`,
    async () => {
      const start = windowStart(window, Date.now());
      const body = narrow(
        indexerStatsSchema,
        await get(client, {
          path: "/api/v1/indexerstats",
          query: start ? { startDate: start.toISOString() } : undefined,
        }),
        "/indexerstats",
      );
      return (body.indexers ?? []).map((row) => ({
        indexerId: row.indexerId,
        queries: row.numberOfQueries ?? 0,
        grabs: row.numberOfGrabs ?? 0,
        failedQueries: row.numberOfFailedQueries ?? 0,
        failedGrabs: row.numberOfFailedGrabs ?? 0,
        avgResponseMs: row.averageResponseTime ?? null,
      }));
    },
    TTL_STATS,
  );
}

export function loadHealth(client: ConnectionClient): Promise<HealthRecord[]> {
  return client.cached(
    "health",
    async () =>
      narrow(
        z.array(healthSchema),
        await get(client, { path: "/api/v1/health" }),
        "/health",
      ).map((row) => ({
        type: (row.type ?? "").toLowerCase(),
        message: row.message ?? "",
      })),
    TTL_CORE,
  );
}
