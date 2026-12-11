// The payload shared by the Radarr, Sonarr and Lidarr tiles: what the shared
// Servarr resolver returns and the shared tile draws. Dependency-free (type
// imports only) because the client tile and widget-payloads.ts both import it.
//
// Never in here: the base URL, the API key, a queue item's downloadId or
// outputPath, an indexer name, or an upstream error text. Health and queue
// messages are the exception the app itself shows its users: they arrive in
// the instance's UI language and are shown as-is, truncated.

import type { IntegrationErrorCode } from "@/lib/dashboards/integrations/core/errors";

export type ServarrApp = "radarr" | "sonarr" | "lidarr";

export const SERVARR_SECTIONS = [
  "stats",
  "health",
  "queue",
  "upcoming",
  "disk",
] as const;
export type ServarrSection = (typeof SERVARR_SECTIONS)[number];

export const SERVARR_STATS = [
  "missing",
  "queued",
  "library",
  "monitored",
  "sizeOnDisk",
] as const;
export type ServarrStat = (typeof SERVARR_STATS)[number];

/** The counters that need the whole library downloaded. */
export const SERVARR_LIBRARY_STATS: readonly ServarrStat[] = [
  "library",
  "monitored",
  "sizeOnDisk",
];

export const RADARR_RELEASE_TYPES = [
  "inCinemas",
  "digitalRelease",
  "physicalRelease",
] as const;
export type RadarrReleaseType = (typeof RADARR_RELEASE_TYPES)[number];

export type ServarrQueueState =
  | "downloading"
  | "queued"
  | "paused"
  | "importing"
  | "completed"
  | "failed"
  | "other";

export type ServarrAttention = "none" | "warning" | "error";

export interface ServarrQueueItem {
  /** First queue record id of the group; a stable React key. */
  id: number;
  /** Movie / series / artist when the app resolved it, else the release name. */
  title: string;
  /** "S02E05" for one episode, "S02" for a season pack; null elsewhere. */
  code: string | null;
  /** Year (Radarr), episode title (Sonarr), album title (Lidarr). */
  subtitle: string | null;
  /** Queue records folded into this row (episodes / albums of one download). */
  recordCount: number;
  /** 0–100; null when the size is unknown. */
  progressPercent: number | null;
  sizeBytes: number | null;
  sizeLeftBytes: number | null;
  /** From estimatedCompletionTime — often absent for queued torrents. */
  etaAt: string | null;
  state: ServarrQueueState;
  attention: ServarrAttention;
  /** The app's own status or error message, ≤ 200 chars. */
  message: string | null;
  downloadClient: string | null;
}

export interface ServarrQueueSection {
  items: ServarrQueueItem[];
  /** Queue records not represented by `items` (the `queued` counter's unit). */
  hiddenRecordCount: number;
}

export type ServarrUpcomingDateKind =
  RadarrReleaseType | "airDate" | "releaseDate";

export interface ServarrUpcomingItem {
  /** Unique within the list (Radarr lists one movie once per release date). */
  key: string;
  title: string;
  code: string | null;
  subtitle: string | null;
  date: string;
  dateKind: ServarrUpcomingDateKind;
  hasFile: boolean;
}

export interface ServarrHealthItem {
  type: "notice" | "warning" | "error";
  source: string;
  /** Shown as-is (the app localises it), ≤ 200 chars. */
  message: string;
}

export interface ServarrHealthSummary {
  errors: number;
  warnings: number;
  notices: number;
  /** Errors first, then warnings, then notices; at most 5. */
  items: ServarrHealthItem[];
}

export interface ServarrDiskVolume {
  path: string;
  label: string | null;
  freeBytes: number;
  totalBytes: number;
}

export interface ServarrLibraryTotals {
  /** Movies / series / artists. */
  total: number;
  monitored: number;
  sizeOnDiskBytes: number;
}

export interface ServarrStats {
  /** Null when not requested or failed (see `failed.missing`). */
  missing: number | null;
  queued: number | null;
  queueAttention: ServarrAttention;
  library: ServarrLibraryTotals | null;
  /** The library is still being read; the next refresh has it. */
  libraryPending: boolean;
}

/** A part of the tile that could not be read while the rest could. */
export type ServarrPart = ServarrSection | "missing" | "queued" | "library";

export interface ServarrPayload {
  app: ServarrApp;
  /** Browser-facing address of the app, for the "open" link. */
  appUrl: string;
  /** The sections the widget asked for, in display order. */
  sections: ServarrSection[];
  /** The counters the widget asked for, in display order. */
  statKeys: ServarrStat[];
  stats: ServarrStats | null;
  health: ServarrHealthSummary | null;
  queue: ServarrQueueSection | null;
  upcoming: { items: ServarrUpcomingItem[]; windowDays: number } | null;
  disk: ServarrDiskVolume[] | null;
  failed: Partial<Record<ServarrPart, IntegrationErrorCode>>;
}
