// The Prowlarr widget's payload: what resolve() returns and the tile draws.
// Dependency-free (no server imports) because the client tile and
// src/lib/dashboards/widget-payloads.ts both import it.

export const PROWLARR_STATS_WINDOWS = ["24h", "7d", "30d", "all"] as const;
export type ProwlarrStatsWindow = (typeof PROWLARR_STATS_WINDOWS)[number];

export const PROWLARR_INDEXER_LISTS = ["none", "attention", "all"] as const;
export type ProwlarrIndexerList = (typeof PROWLARR_INDEXER_LISTS)[number];

/**
 * `failing` = Prowlarr has the indexer blocked after errors (it is listed by
 * /indexerstatus); `disabled` = switched off by the user. A disabled indexer
 * is never `failing`, even if a stale block row exists for it.
 */
export type ProwlarrIndexerState = "healthy" | "failing" | "disabled";

export interface ProwlarrIndexer {
  id: number;
  name: string;
  state: ProwlarrIndexerState;
  protocol: "torrent" | "usenet" | "unknown";
  privacy: "public" | "semiPrivate" | "private" | "unknown";
  /** ISO. Set while the indexer is blocked: when Prowlarr retries it. */
  disabledUntil: string | null;
  /** Window stats; null when stats are off or unavailable. */
  queries: number | null;
  grabs: number | null;
  failedQueries: number | null;
  avgResponseMs: number | null;
}

export interface ProwlarrStats {
  window: ProwlarrStatsWindow;
  queries: number;
  grabs: number;
  failedQueries: number;
  failedGrabs: number;
}

export interface ProwlarrHealthItem {
  level: "notice" | "warning" | "error";
  /** Prowlarr's own English text, plain, at most 200 characters. */
  message: string;
}

export interface ProwlarrHealth {
  errors: number;
  warnings: number;
  /** Errors first, at most three. */
  items: ProwlarrHealthItem[];
}

export interface ProwlarrPayload {
  version: string | null;
  counts: { total: number; enabled: number; disabled: number; failing: number };
  /** null: switched off in the config, or the call failed (see `unavailable`). */
  stats: ProwlarrStats | null;
  /** null: switched off in the config, or the call failed (see `unavailable`). */
  health: ProwlarrHealth | null;
  /** Optional blocks whose call failed while the indexers loaded fine. */
  unavailable: ("stats" | "health")[];
  /**
   * Filtered by the config's `indexerList`, sorted failing → disabled →
   * healthy → name, cut to `limit`.
   */
  indexers: ProwlarrIndexer[];
  /** How many indexers matched the filter before the cut ("and N more"). */
  indexersMatched: number;
  /** Where a browser opens Prowlarr. */
  appUrl: string;
}
