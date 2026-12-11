// The qBittorrent widget's payload: what resolve() returns and the tile draws.
// Dependency-free (no server imports) because the client tile and
// src/lib/dashboards/widget-payloads.ts both import it.
//
// Byte counts and speeds are plain numbers: qBittorrent sends them as JSON
// numbers and even all-time totals stay far below 2^53 bytes.

/** Which torrents the list shows. Applied to the snapshot, never sent upstream
 *  (the `filter=` values differ between qBittorrent 4.x and 5.x). */
export const QBITTORRENT_FILTERS = [
  "all",
  "downloading",
  "seeding",
  "paused",
  "errored",
  "active",
] as const;
export type QbittorrentFilter = (typeof QBITTORRENT_FILTERS)[number];

/** List order; `speed` is download + upload speed. */
export const QBITTORRENT_SORTS = [
  "speed",
  "progress",
  "eta",
  "added",
  "ratio",
  "size",
  "name",
] as const;
export type QbittorrentSort = (typeof QBITTORRENT_SORTS)[number];

/** Defaults of the widget's own options, shared by the schema and the form. */
export const QBITTORRENT_DEFAULTS = {
  showTorrents: true,
  filter: "downloading",
  sort: "speed",
  descending: true,
  hideCompleted: false,
  showFooter: true,
  limit: 5,
} as const satisfies {
  showTorrents: boolean;
  filter: QbittorrentFilter;
  sort: QbittorrentSort;
  descending: boolean;
  hideCompleted: boolean;
  showFooter: boolean;
  limit: number;
};

export const QBITTORRENT_LIMIT_MAX = 20;

/** The raw torrent `state` strings of 4.x and 5.x, folded into what the tile
 *  distinguishes. Any unknown string becomes `unknown`. */
export type QbittorrentStateGroup =
  | "downloading"
  | "stalledDownload"
  | "queuedDownload"
  | "checkingDownload"
  | "seeding"
  | "stalledUpload"
  | "queuedUpload"
  | "checkingUpload"
  | "checking"
  | "paused"
  | "error"
  | "moving"
  | "unknown";

export type QbittorrentConnectionStatus =
  "connected" | "firewalled" | "disconnected";

export interface QbittorrentTorrent {
  hash: string;
  /** Truncated server-side. */
  name: string;
  group: QbittorrentStateGroup;
  /** 0..1 */
  progress: number;
  /** Null = infinite or unknown. */
  etaSeconds: number | null;
  /** Null = infinite or unknown. */
  ratio: number | null;
  sizeBytes: number;
  /** Bytes per second. */
  downSpeed: number;
  upSpeed: number;
  /** ISO timestamp. */
  addedAt: string | null;
}

/** Torrent counts (not peers). `completed` overlaps seeding and paused;
 *  checking, moving and unknown torrents count only toward `total`. */
export interface QbittorrentCounts {
  total: number;
  downloading: number;
  seeding: number;
  paused: number;
  errored: number;
  completed: number;
  active: number;
}

export interface QbittorrentPayload {
  connectionStatus: QbittorrentConnectionStatus | null;
  /** Bytes per second. */
  downSpeed: number;
  upSpeed: number;
  /** Bytes per second; null = unlimited. */
  downLimit: number | null;
  upLimit: number | null;
  altSpeedActive: boolean;
  sessionDownloaded: number | null;
  sessionUploaded: number | null;
  allTimeDownloaded: number | null;
  allTimeUploaded: number | null;
  /** Null when qBittorrent reports "-" (nothing downloaded yet). */
  globalRatio: number | null;
  /** Free space of the default save path; null when not reported yet. */
  freeSpace: number | null;
  counts: QbittorrentCounts;
  /** Filtered, sorted and limited; null when the widget hides the list. */
  torrents: QbittorrentTorrent[] | null;
  /** How many torrents match the filter before the limit. */
  matchingCount: number;
  filter: QbittorrentFilter;
  showFooter: boolean;
  /** The WebUI address a browser can open. */
  appUrl: string;
}
