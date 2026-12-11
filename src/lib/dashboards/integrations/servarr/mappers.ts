import type {
  RadarrReleaseType,
  ServarrApp,
  ServarrAttention,
  ServarrDiskVolume,
  ServarrHealthItem,
  ServarrHealthSummary,
  ServarrLibraryTotals,
  ServarrQueueItem,
  ServarrQueueSection,
  ServarrQueueState,
  ServarrUpcomingItem,
} from "@/lib/dashboards/integrations/servarr/types";

// Pure functions from the apps' JSON to the tile's payload. No I/O. Inputs are
// `unknown`: the apps' documents differ slightly across versions, so each field
// is read with a typeof check and a fallback instead of a strict schema that
// would fail a whole section over one field.

export const MESSAGE_MAX = 200;
const HEALTH_ITEMS_MAX = 5;
const DISK_VOLUMES_MAX = 4;
const DISK_SAME_FREE_RATIO = 0.001;

type Json = Record<string, unknown>;

function record(value: unknown): Json {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : {};
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function isoDate(value: unknown): string | null {
  const text = str(value);
  if (!text) return null;
  const time = Date.parse(text);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

export function truncate(text: string, max = MESSAGE_MAX): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

const pad2 = (value: number) => String(value).padStart(2, "0");

function episodeCode(season: number | null, episode: number | null) {
  if (season === null) return null;
  return episode === null
    ? `S${pad2(season)}`
    : `S${pad2(season)}E${pad2(episode)}`;
}

// ---- health -----------------------------------------------------------------

const HEALTH_RANK = { error: 0, warning: 1, notice: 2 } as const;

/** Counts by type; lists errors, then warnings, then notices. */
export function mapHealth(raw: readonly unknown[]): ServarrHealthSummary {
  const items: ServarrHealthItem[] = [];
  for (const entry of raw) {
    const check = record(entry);
    const type = check.type;
    if (type !== "error" && type !== "warning" && type !== "notice") continue;
    items.push({
      type,
      source: str(check.source) ?? "",
      message: truncate(str(check.message) ?? ""),
    });
  }
  items.sort((a, b) => HEALTH_RANK[a.type] - HEALTH_RANK[b.type]);
  const count = (type: ServarrHealthItem["type"]) =>
    items.filter((item) => item.type === type).length;
  return {
    errors: count("error"),
    warnings: count("warning"),
    notices: count("notice"),
    items: items.slice(0, HEALTH_ITEMS_MAX),
  };
}

// ---- queue status -------------------------------------------------------------

export function mapQueueStatus(raw: Json): {
  queued: number;
  attention: ServarrAttention;
} {
  const errors = raw.errors === true || raw.unknownErrors === true;
  const warnings = raw.warnings === true || raw.unknownWarnings === true;
  return {
    queued: num(raw.totalCount) ?? 0,
    attention: errors ? "error" : warnings ? "warning" : "none",
  };
}

// ---- queue ---------------------------------------------------------------------

/**
 * State and attention of one queue record. The tracked-download state (what
 * the app does with the file) wins over the download client's status.
 */
export function queueState(raw: Json): {
  state: ServarrQueueState;
  attention: ServarrAttention;
} {
  const tracked = raw.trackedDownloadState;
  const trackedStatus = raw.trackedDownloadStatus;
  let attention: ServarrAttention =
    trackedStatus === "error"
      ? "error"
      : trackedStatus === "warning"
        ? "warning"
        : "none";
  const raise = (level: ServarrAttention) => {
    if (level === "error" || (level === "warning" && attention === "none")) {
      attention = level;
    }
  };

  let state: ServarrQueueState;
  if (tracked === "importBlocked") {
    state = "importing";
    raise("warning");
  } else if (tracked === "importPending" || tracked === "importing") {
    state = "importing";
  } else if (tracked === "failed" || tracked === "failedPending") {
    state = "failed";
    raise("error");
  } else {
    switch (raw.status) {
      case "downloading":
        state = "downloading";
        break;
      case "queued":
      case "delay":
        state = "queued";
        break;
      case "paused":
        state = "paused";
        break;
      case "completed":
        state = "completed";
        break;
      case "failed":
        state = "failed";
        raise("error");
        break;
      case "warning":
        // A stalled torrent: the client still holds it, but nothing moves.
        state = "queued";
        raise("warning");
        break;
      case "downloadClientUnavailable":
        state = "other";
        raise("error");
        break;
      default:
        state = "other";
    }
  }
  return { state, attention };
}

function queueMessage(raw: Json): string | null {
  const error = str(raw.errorMessage);
  if (error) return truncate(error);
  if (Array.isArray(raw.statusMessages)) {
    for (const entry of raw.statusMessages) {
      const status = record(entry);
      const first = Array.isArray(status.messages)
        ? str(status.messages[0])
        : null;
      const text = first ?? str(status.title);
      if (text) return truncate(text);
    }
  }
  return null;
}

/** Media title and its detail line, from the record's embedded objects. */
function queueTitle(
  app: ServarrApp,
  raw: Json,
): { title: string; code: string | null; subtitle: string | null } {
  const release = str(raw.title) ?? "";
  if (app === "radarr") {
    const movie = record(raw.movie);
    const year = num(movie.year);
    return {
      title: str(movie.title) ?? release,
      code: null,
      subtitle: str(movie.title) && year ? String(year) : null,
    };
  }
  if (app === "sonarr") {
    const series = record(raw.series);
    const episode = record(raw.episode);
    const title = str(series.title);
    return {
      title: title ?? release,
      code: title
        ? episodeCode(
            num(episode.seasonNumber) ?? num(raw.seasonNumber),
            num(episode.episodeNumber),
          )
        : null,
      subtitle: title ? str(episode.title) : null,
    };
  }
  const artist = str(record(raw.artist).artistName);
  return {
    title: artist ?? release,
    code: null,
    subtitle: artist ? str(record(raw.album).title) : null,
  };
}

const STATE_ORDER: Record<ServarrQueueState, number> = {
  downloading: 0,
  importing: 1,
  queued: 2,
  paused: 3,
  completed: 4,
  failed: 5,
  other: 6,
};

/**
 * Queue rows for the tile. Sonarr and Lidarr list one record per episode /
 * album, so the records of one download (same `downloadId`) become one row; its
 * size is the download's, never summed. Rows in progress come first, the rest
 * keep the app's order (soonest done first).
 */
export function mapQueue(
  app: ServarrApp,
  page: { totalRecords: number | null; records: readonly unknown[] },
  limit: number,
): ServarrQueueSection {
  const groups = new Map<string, Json[]>();
  page.records.forEach((entry, index) => {
    const raw = record(entry);
    const key = str(raw.downloadId) ?? `record:${num(raw.id) ?? index}`;
    const group = groups.get(key);
    if (group) group.push(raw);
    else groups.set(key, [raw]);
  });

  const rows = [...groups.values()].map((records, order) => {
    const first = records[0];
    const { title, code, subtitle } = queueTitle(app, first);
    let state = queueState(first);
    for (const other of records.slice(1)) {
      const next = queueState(other);
      if (next.attention === "error" || state.attention === "none") {
        state = { state: state.state, attention: next.attention };
      }
    }
    const size = num(first.size);
    const sizeLeft = num(first.sizeleft);
    const progress =
      size !== null && size > 0 && sizeLeft !== null
        ? Math.min(100, Math.max(0, ((size - sizeLeft) / size) * 100))
        : null;
    const seasons = new Set(
      records.map(
        (raw) => num(record(raw.episode).seasonNumber) ?? num(raw.seasonNumber),
      ),
    );
    const item: ServarrQueueItem = {
      id: num(first.id) ?? order,
      title,
      // A season pack shows its season, not its first episode.
      code:
        app === "sonarr" && records.length > 1 && code
          ? seasons.size === 1
            ? code.replace(/E\d+$/, "")
            : null
          : code,
      subtitle: records.length > 1 ? null : subtitle,
      recordCount: records.length,
      progressPercent:
        progress === null ? null : Math.round(progress * 10) / 10,
      sizeBytes: size,
      sizeLeftBytes: sizeLeft,
      etaAt: isoDate(first.estimatedCompletionTime),
      state: state.state,
      attention: state.attention,
      message: queueMessage(first),
      downloadClient: str(first.downloadClient),
    };
    return { item, order };
  });

  rows.sort(
    (a, b) =>
      STATE_ORDER[a.item.state] - STATE_ORDER[b.item.state] ||
      a.order - b.order,
  );
  const items = rows.slice(0, limit).map((row) => row.item);
  const shown = items.reduce((sum, item) => sum + item.recordCount, 0);
  const total = page.totalRecords ?? page.records.length;
  return { items, hiddenRecordCount: Math.max(0, total - shown) };
}

// ---- upcoming --------------------------------------------------------------------

const DAY_MS = 86_400_000;

/** From the start of today (UTC) to the end of day `daysAhead`. */
export function calendarWindow(
  now: Date,
  daysAhead: number,
): { start: Date; end: Date } {
  const start = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  return { start, end: new Date(start.getTime() + (daysAhead + 1) * DAY_MS) };
}

export function mapUpcoming(
  app: ServarrApp,
  raw: readonly unknown[],
  options: {
    start: Date;
    end: Date;
    limit: number;
    showUnmonitored: boolean;
    releaseTypes?: readonly RadarrReleaseType[];
  },
): ServarrUpcomingItem[] {
  const from = options.start.getTime();
  const to = options.end.getTime();
  const inWindow = (date: string) => {
    const time = Date.parse(date);
    return time >= from && time < to;
  };
  const items: ServarrUpcomingItem[] = [];

  for (const entry of raw) {
    const item = record(entry);
    if (!options.showUnmonitored && item.monitored === false) continue;
    const id = num(item.id) ?? items.length;
    const hasFile = item.hasFile === true;

    if (app === "radarr") {
      const title = str(item.title) ?? "";
      const year = num(item.year);
      for (const kind of options.releaseTypes ?? []) {
        const date = isoDate(item[kind]);
        if (!date || !inWindow(date)) continue;
        items.push({
          key: `${id}:${kind}`,
          title,
          code: null,
          subtitle: year ? String(year) : null,
          date,
          dateKind: kind,
          hasFile,
        });
      }
    } else if (app === "sonarr") {
      const date = isoDate(item.airDateUtc);
      if (!date || !inWindow(date)) continue;
      items.push({
        key: String(id),
        title: str(record(item.series).title) ?? str(item.title) ?? "",
        code: episodeCode(num(item.seasonNumber), num(item.episodeNumber)),
        subtitle: str(item.title),
        date,
        dateKind: "airDate",
        hasFile,
      });
    } else {
      const date = isoDate(item.releaseDate);
      if (!date || !inWindow(date)) continue;
      const statistics = record(item.statistics);
      const tracks = num(statistics.trackCount);
      items.push({
        key: String(id),
        title: str(item.title) ?? "",
        code: null,
        subtitle: str(record(item.artist).artistName),
        date,
        dateKind: "releaseDate",
        hasFile:
          tracks !== null &&
          tracks > 0 &&
          num(statistics.trackFileCount) === tracks,
      });
    }
  }

  return items
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
    .slice(0, options.limit);
}

// ---- disk ------------------------------------------------------------------------

/**
 * The volumes worth showing. An app lists every mount it sees — `/`, `/config`,
 * `/data`, `/downloads` of one disk — so mounts with the same size and the same
 * free space are one volume; the first path wins. "Same free space" allows
 * 0.1 % of the size: the app reads each mount at a slightly different moment,
 * and on a disk being written to the figures differ by a few hundred KB (seen
 * live on Lidarr). Zero-sized pseudo mounts are dropped. The fullest come first.
 */
export function mapDisk(raw: readonly unknown[]): ServarrDiskVolume[] {
  const volumes: ServarrDiskVolume[] = [];
  for (const entry of raw) {
    const disk = record(entry);
    const total = num(disk.totalSpace);
    const free = num(disk.freeSpace);
    if (total === null || free === null || total <= 0) continue;
    const same = volumes.some(
      (volume) =>
        volume.totalBytes === total &&
        Math.abs(volume.freeBytes - free) <= total * DISK_SAME_FREE_RATIO,
    );
    if (same) continue;
    volumes.push({
      path: str(disk.path) ?? "",
      label: str(disk.label),
      freeBytes: free,
      totalBytes: total,
    });
  }
  return volumes
    .sort((a, b) => a.freeBytes / a.totalBytes - b.freeBytes / b.totalBytes)
    .slice(0, DISK_VOLUMES_MAX);
}

// ---- library -----------------------------------------------------------------------

/** Movies / series / artists: how many, how many monitored, bytes on disk. */
export function reduceLibrary(raw: readonly unknown[]): ServarrLibraryTotals {
  let monitored = 0;
  let sizeOnDiskBytes = 0;
  for (const entry of raw) {
    const item = record(entry);
    if (item.monitored === true) monitored++;
    sizeOnDiskBytes +=
      num(record(item.statistics).sizeOnDisk) ?? num(item.sizeOnDisk) ?? 0;
  }
  return { total: raw.length, monitored, sizeOnDiskBytes };
}
