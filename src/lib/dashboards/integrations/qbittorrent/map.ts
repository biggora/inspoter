import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import type { QbittorrentConfig } from "@/lib/dashboards/integrations/qbittorrent/schema";
import type {
  QbittorrentConnectionStatus,
  QbittorrentCounts,
  QbittorrentFilter,
  QbittorrentPayload,
  QbittorrentSort,
  QbittorrentStateGroup,
  QbittorrentTorrent,
} from "@/lib/dashboards/integrations/qbittorrent/types";

// Pure mapping of `GET /api/v2/sync/maindata?rid=0` into what the tile draws.
// The snapshot (all torrents, already narrowed) is what the connection caches;
// each widget then applies its own filter, sort and limit to it, so two widgets
// with different options still cost one upstream call.
//
// Only the fields below leave this module: paths, magnet links, trackers and
// the external IP address in `server_state` stay out of the payload.

/** `eta` qBittorrent reports when there is no estimate (100 days). */
const ETA_INFINITE = 8_640_000;
/** Ratios at or above this are "infinite" (qBittorrent caps them at 9999). */
const RATIO_INFINITE = 9_999;
const NAME_MAX = 200;

export interface QbittorrentSnapshot {
  connectionStatus: QbittorrentConnectionStatus | null;
  downSpeed: number;
  upSpeed: number;
  downLimit: number | null;
  upLimit: number | null;
  altSpeedActive: boolean;
  sessionDownloaded: number | null;
  sessionUploaded: number | null;
  allTimeDownloaded: number | null;
  allTimeUploaded: number | null;
  globalRatio: number | null;
  freeSpace: number | null;
  torrents: QbittorrentTorrent[];
}

const STATE_GROUPS: Record<string, QbittorrentStateGroup> = {
  downloading: "downloading",
  forcedDL: "downloading",
  metaDL: "downloading",
  forcedMetaDL: "downloading",
  allocating: "downloading",
  stalledDL: "stalledDownload",
  queuedDL: "queuedDownload",
  checkingDL: "checkingDownload",
  uploading: "seeding",
  forcedUP: "seeding",
  stalledUP: "stalledUpload",
  queuedUP: "queuedUpload",
  checkingUP: "checkingUpload",
  checkingResumeData: "checking",
  queuedForChecking: "checking",
  // 4.x spells a stopped torrent "paused", 5.x "stopped".
  pausedDL: "paused",
  pausedUP: "paused",
  stoppedDL: "paused",
  stoppedUP: "paused",
  error: "error",
  missingFiles: "error",
  moving: "moving",
};

export function classifyState(state: unknown): QbittorrentStateGroup {
  return typeof state === "string" && Object.hasOwn(STATE_GROUPS, state)
    ? STATE_GROUPS[state]
    : "unknown";
}

const DOWNLOAD_GROUPS = new Set<QbittorrentStateGroup>([
  "downloading",
  "stalledDownload",
  "queuedDownload",
  "checkingDownload",
]);
const SEED_GROUPS = new Set<QbittorrentStateGroup>([
  "seeding",
  "stalledUpload",
  "queuedUpload",
  "checkingUpload",
]);

type Raw = Record<string, unknown>;

function isRecord(value: unknown): value is Raw {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonNegative(value: unknown): number {
  const n = finite(value);
  return n !== null && n > 0 ? n : 0;
}

/** A rate limit; 0 (or anything not positive) means unlimited. */
function limit(value: unknown): number | null {
  const n = finite(value);
  return n !== null && n > 0 ? n : null;
}

function counter(value: unknown): number | null {
  const n = finite(value);
  return n !== null && n >= 0 ? n : null;
}

/** `global_ratio` is a string ("1.37", or "-" when undefined). */
function parseGlobalRatio(value: unknown): number | null {
  const n =
    typeof value === "string" ? Number.parseFloat(value) : finite(value);
  return n !== null && Number.isFinite(n) && n >= 0 ? n : null;
}

function connectionStatus(value: unknown): QbittorrentConnectionStatus | null {
  return value === "connected" ||
    value === "firewalled" ||
    value === "disconnected"
    ? value
    : null;
}

function mapTorrent(hash: string, raw: Raw): QbittorrentTorrent {
  const name = typeof raw.name === "string" ? raw.name : "";
  const progress = Math.min(1, nonNegative(raw.progress));
  const eta = finite(raw.eta);
  const ratio = finite(raw.ratio);
  const added = finite(raw.added_on);
  return {
    hash,
    name: name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1)}…` : name,
    group: classifyState(raw.state),
    progress,
    etaSeconds: eta !== null && eta >= 0 && eta < ETA_INFINITE ? eta : null,
    ratio:
      ratio !== null && ratio >= 0 && ratio < RATIO_INFINITE ? ratio : null,
    // `size` counts the selected files only; fall back to the whole torrent.
    sizeBytes: nonNegative(raw.size) || nonNegative(raw.total_size),
    downSpeed: nonNegative(raw.dlspeed),
    upSpeed: nonNegative(raw.upspeed),
    addedAt:
      added !== null && added > 0 ? new Date(added * 1000).toISOString() : null,
  };
}

/** Throws BAD_RESPONSE when the document is not a maindata snapshot. */
export function parseMaindata(body: unknown): QbittorrentSnapshot {
  if (!isRecord(body) || !isRecord(body.server_state)) {
    throw new IntegrationError(
      "BAD_RESPONSE",
      "The answer is not a qBittorrent maindata snapshot",
    );
  }
  const state = body.server_state;
  const torrents = isRecord(body.torrents) ? body.torrents : {};
  const free = finite(state.free_space_on_disk);
  return {
    connectionStatus: connectionStatus(state.connection_status),
    downSpeed: nonNegative(state.dl_info_speed),
    upSpeed: nonNegative(state.up_info_speed),
    downLimit: limit(state.dl_rate_limit),
    upLimit: limit(state.up_rate_limit),
    altSpeedActive: state.use_alt_speed_limits === true,
    sessionDownloaded: counter(state.dl_info_data),
    sessionUploaded: counter(state.up_info_data),
    allTimeDownloaded: counter(state.alltime_dl),
    allTimeUploaded: counter(state.alltime_ul),
    globalRatio: parseGlobalRatio(state.global_ratio),
    freeSpace: free !== null && free > 0 ? free : null,
    torrents: Object.entries(torrents)
      .filter((entry): entry is [string, Raw] => isRecord(entry[1]))
      .map(([hash, raw]) => mapTorrent(hash, raw)),
  };
}

export function countTorrents(
  torrents: readonly QbittorrentTorrent[],
): QbittorrentCounts {
  const counts: QbittorrentCounts = {
    total: torrents.length,
    downloading: 0,
    seeding: 0,
    paused: 0,
    errored: 0,
    completed: 0,
    active: 0,
  };
  for (const torrent of torrents) {
    if (DOWNLOAD_GROUPS.has(torrent.group)) counts.downloading++;
    else if (SEED_GROUPS.has(torrent.group)) counts.seeding++;
    else if (torrent.group === "paused") counts.paused++;
    else if (torrent.group === "error") counts.errored++;
    if (torrent.progress >= 1) counts.completed++;
    if (torrent.downSpeed > 0 || torrent.upSpeed > 0) counts.active++;
  }
  return counts;
}

function matchesFilter(
  torrent: QbittorrentTorrent,
  filter: QbittorrentFilter,
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "downloading":
      return DOWNLOAD_GROUPS.has(torrent.group);
    case "seeding":
      return SEED_GROUPS.has(torrent.group);
    case "paused":
      return torrent.group === "paused";
    case "errored":
      return torrent.group === "error";
    case "active":
      return torrent.downSpeed > 0 || torrent.upSpeed > 0;
  }
}

/** The sort key; null always sorts last, whatever the direction. */
function sortKey(
  torrent: QbittorrentTorrent,
  sort: Exclude<QbittorrentSort, "name">,
): number | null {
  switch (sort) {
    case "speed":
      return torrent.downSpeed + torrent.upSpeed;
    case "progress":
      return torrent.progress;
    case "eta":
      return torrent.etaSeconds;
    case "added":
      return torrent.addedAt === null ? null : Date.parse(torrent.addedAt);
    case "ratio":
      return torrent.ratio;
    case "size":
      return torrent.sizeBytes;
  }
}

function compareTorrents(
  a: QbittorrentTorrent,
  b: QbittorrentTorrent,
  sort: QbittorrentSort,
  descending: boolean,
): number {
  const byName = a.name.localeCompare(b.name);
  if (sort === "name") return descending ? -byName : byName;
  const ka = sortKey(a, sort);
  const kb = sortKey(b, sort);
  if (ka === null || kb === null) {
    if (ka === kb) return byName;
    return ka === null ? 1 : -1;
  }
  if (ka !== kb) return descending ? kb - ka : ka - kb;
  return byName;
}

/** One widget's view of the shared snapshot. */
export function buildPayload(
  snapshot: QbittorrentSnapshot,
  config: QbittorrentConfig,
  appUrl: string,
): QbittorrentPayload {
  const { torrents, ...server } = snapshot;
  const matching = torrents.filter(
    (torrent) =>
      matchesFilter(torrent, config.filter) &&
      !(config.hideCompleted && torrent.progress >= 1),
  );
  const list = config.showTorrents
    ? [...matching]
        .sort((a, b) => compareTorrents(a, b, config.sort, config.descending))
        .slice(0, config.limit)
    : null;
  return {
    ...server,
    counts: countTorrents(torrents),
    torrents: list,
    matchingCount: matching.length,
    filter: config.filter,
    showFooter: config.showFooter,
    appUrl,
  };
}
