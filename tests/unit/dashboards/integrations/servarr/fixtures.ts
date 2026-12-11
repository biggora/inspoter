// Upstream documents of Radarr 7, Sonarr 4 and Lidarr 3, shaped like the real
// answers (field names, nesting, types and quirks taken from captured responses
// of live instances on 2026-12-11) but scrubbed: fake titles, no keys, hosts
// only example.test, invented ids and sizes. The Sonarr and Lidarr queue
// records are SYNTHESIZED from the API schema — both live queues were empty —
// including the "one record per episode/album, shared downloadId" shape.

import { vi } from "vitest";
import type { ResolvedConnection } from "@/lib/dashboards/integrations/core/client";
import type { ServarrApp } from "@/lib/dashboards/integrations/servarr/types";

export const API_KEY = "fixture-api-key-0123456789abcdef";
export const BASE_URL = "https://media.example.test/arr";

export function connection(
  app: "RADARR" | "SONARR" | "LIDARR",
  overrides: Partial<ResolvedConnection> = {},
): ResolvedConnection {
  return {
    id: `conn-${app.toLowerCase()}`,
    workspaceId: "ws-1",
    app,
    label: app,
    baseUrl: BASE_URL,
    publicUrl: "https://arr.example.test",
    allowInsecureTls: false,
    revision: 1,
    secret: { apiKey: API_KEY },
    ...overrides,
  };
}

export const SYSTEM_STATUS: Record<ServarrApp, object> = {
  radarr: {
    appName: "Radarr",
    instanceName: "Radarr",
    version: "7.0.3.10918",
    urlBase: "",
    isDocker: true,
    authentication: "external",
  },
  sonarr: {
    appName: "Sonarr",
    instanceName: "Sonarr",
    version: "4.0.20.3014",
    urlBase: "",
    isDocker: true,
  },
  lidarr: {
    appName: "Lidarr",
    instanceName: "Lidarr",
    version: "3.1.0.4875",
    urlBase: "",
    isDocker: true,
  },
};

export const HEALTH = [
  {
    source: "IndexerLongTermStatusCheck",
    type: "warning",
    message:
      "Все индексаторы недоступны из-за сбоев более 6 часов: ExampleTracker",
    wikiUrl:
      "https://wiki.servarr.com/radarr/system#indexers-are-unavailable-due-to-failures",
  },
  {
    source: "UpdateCheck",
    type: "notice",
    message: "New update is available: v9.9.9",
    wikiUrl: "https://wiki.servarr.com/lidarr/system#new-update-is-available",
  },
];

export const QUEUE_STATUS = {
  radarr: {
    id: 0,
    totalCount: 5,
    count: 4,
    unknownCount: 1,
    errors: false,
    warnings: false,
    unknownErrors: false,
    unknownWarnings: true,
  },
  sonarr: {
    totalCount: 4,
    count: 4,
    unknownCount: 0,
    errors: false,
    warnings: false,
    unknownErrors: false,
    unknownWarnings: false,
  },
  lidarr: {
    totalCount: 2,
    count: 2,
    unknownCount: 0,
    errors: true,
    warnings: false,
    unknownErrors: false,
    unknownWarnings: false,
  },
} satisfies Record<ServarrApp, object>;

const GiB = 1024 ** 3;

function page(records: object[], totalRecords = records.length) {
  return {
    page: 1,
    pageSize: 10,
    sortKey: "timeleft",
    sortDirection: "ascending",
    totalRecords,
    records,
  };
}

/** 4 matched + 1 unknown movie; `timeleft` null as on the live instance. */
export const RADARR_QUEUE = page([
  {
    id: 101,
    movieId: 7,
    movie: { id: 7, title: "Example Movie One", year: 2024 },
    size: 16 * GiB,
    sizeleft: 4 * GiB,
    title: "Example.Movie.One.2024.2160p.WEB-DL-GRP",
    timeleft: null,
    status: "queued",
    trackedDownloadStatus: "ok",
    trackedDownloadState: "downloading",
    statusMessages: [],
    downloadId: "AAAA000000000000000000000000000000000001",
    protocol: "torrent",
    downloadClient: "qBittorrent",
    indexer: "ExampleIndexer",
    outputPath: "/downloads/secret-folder/Example.Movie.One",
  },
  {
    id: 102,
    movieId: 8,
    movie: { id: 8, title: "Example Movie Two", year: 2025 },
    size: 8 * GiB,
    sizeleft: 2 * GiB,
    title: "Example.Movie.Two.2025.1080p.BluRay-GRP",
    estimatedCompletionTime: "2030-01-01T12:00:00Z",
    timeleft: "00:12:34",
    status: "downloading",
    trackedDownloadStatus: "ok",
    trackedDownloadState: "downloading",
    statusMessages: [],
    downloadId: "AAAA000000000000000000000000000000000002",
    protocol: "torrent",
    downloadClient: "qBittorrent",
  },
  {
    id: 103,
    movieId: 9,
    movie: { id: 9, title: "Example Movie Three", year: 2023 },
    size: 0,
    sizeleft: 0,
    title: "Example.Movie.Three.2023.720p-GRP",
    timeleft: null,
    status: "warning",
    trackedDownloadStatus: "ok",
    trackedDownloadState: "downloading",
    statusMessages: [],
    errorMessage: "Нет подключений",
    downloadId: "AAAA000000000000000000000000000000000003",
    protocol: "torrent",
    downloadClient: "qBittorrent",
  },
  {
    id: 104,
    movieId: 10,
    movie: { id: 10, title: "Example Movie Four", year: 2022 },
    size: 4 * GiB,
    sizeleft: 0,
    title: "Example.Movie.Four.2022.1080p-GRP",
    status: "completed",
    trackedDownloadStatus: "warning",
    trackedDownloadState: "importBlocked",
    statusMessages: [
      {
        title: "Example.Movie.Four.2022.1080p-GRP",
        messages: ["Not an upgrade for existing movie file"],
      },
    ],
    downloadId: "AAAA000000000000000000000000000000000004",
    protocol: "torrent",
    downloadClient: "qBittorrent",
  },
  {
    // An unmatched ("unknown") item: no movie, the release name is all there is.
    id: 105,
    size: 2 * GiB,
    sizeleft: 2 * GiB,
    title: "Unknown.Release.2021.1080p-GRP",
    status: "paused",
    trackedDownloadStatus: "warning",
    trackedDownloadState: "downloading",
    statusMessages: [],
    downloadId: "AAAA000000000000000000000000000000000005",
    protocol: "torrent",
    downloadClient: "qBittorrent",
  },
]);

/** A 3-episode season pack (one download) and a single episode. */
export const SONARR_QUEUE = page(
  [1, 2, 3]
    .map((episode) => ({
      id: 200 + episode,
      seriesId: 3,
      episodeId: 3000 + episode,
      seasonNumber: 2,
      series: { id: 3, title: "Example Show" },
      episode: {
        id: 3000 + episode,
        seasonNumber: 2,
        episodeNumber: episode,
        title: `Pilot Part ${episode}`,
      },
      size: 12 * GiB,
      sizeleft: 3 * GiB,
      title: "Example.Show.S02.1080p.WEB-DL-GRP",
      status: "downloading",
      trackedDownloadStatus: "ok",
      trackedDownloadState: "downloading",
      statusMessages: [],
      downloadId: "BBBB000000000000000000000000000000000001",
      protocol: "torrent",
      downloadClient: "qBittorrent",
    }))
    .concat([
      {
        id: 210,
        seriesId: 4,
        episodeId: 4005,
        seasonNumber: 1,
        series: { id: 4, title: "Another Show" },
        episode: {
          id: 4005,
          seasonNumber: 1,
          episodeNumber: 5,
          title: "The Fifth",
        },
        size: 1 * GiB,
        sizeleft: 1 * GiB,
        title: "Another.Show.S01E05.720p-GRP",
        status: "queued",
        trackedDownloadStatus: "ok",
        trackedDownloadState: "downloading",
        statusMessages: [],
        downloadId: "BBBB000000000000000000000000000000000002",
        protocol: "usenet",
        downloadClient: "SABnzbd",
      },
    ]),
);

/** Two albums of one artist in one download, failed. */
export const LIDARR_QUEUE = page(
  [1, 2].map((album) => ({
    id: 300 + album,
    artistId: 5,
    albumId: 500 + album,
    artist: { id: 5, artistName: "Example Artist" },
    album: { id: 500 + album, title: `Example Album ${album}` },
    size: 800 * 1024 ** 2,
    sizeleft: 0,
    title: "Example.Artist-Discography-FLAC",
    status: "completed",
    trackedDownloadStatus: "error",
    trackedDownloadState: "failed",
    statusMessages: [],
    errorMessage: "Import failed",
    downloadId: "CCCC000000000000000000000000000000000001",
    protocol: "torrent",
    downloadClient: "qBittorrent",
  })),
);

export const QUEUE: Record<ServarrApp, object> = {
  radarr: RADARR_QUEUE,
  sonarr: SONARR_QUEUE,
  lidarr: LIDARR_QUEUE,
};

export const MISSING: Record<ServarrApp, number> = {
  radarr: 8,
  sonarr: 159,
  lidarr: 40,
};

export function missingPage(total: number, pageSize: number) {
  return {
    page: 1,
    pageSize,
    sortKey: "movieMetadata.sortTitle",
    sortDirection: "descending",
    totalRecords: total,
    records: [],
  };
}

/** Four mounts of one volume (as live, one read a moment later), a second
 * volume, a zero-size mount. */
export const DISKSPACE = [
  {
    path: "/",
    label: "",
    freeSpace: 4_290_000_000_000,
    totalSpace: 6_780_000_000_000,
  },
  {
    path: "/config",
    label: "",
    freeSpace: 4_290_000_000_000,
    totalSpace: 6_780_000_000_000,
  },
  {
    path: "/data",
    label: "",
    freeSpace: 4_290_000_000_000,
    totalSpace: 6_780_000_000_000,
  },
  {
    path: "/data/music",
    label: null,
    // Read a moment later while a download writes: a few hundred KB less free.
    freeSpace: 4_289_999_700_000,
    totalSpace: 6_780_000_000_000,
  },
  {
    path: "/scratch",
    label: "scratch",
    freeSpace: 10_000_000_000,
    totalSpace: 100_000_000_000,
  },
  { path: "/proc", label: "", freeSpace: 0, totalSpace: 0 },
];

/** Calendar items around a fixed "now" of 2026-12-11T10:00:00Z. */
export const NOW = new Date("2026-12-11T10:00:00Z");

export const CALENDAR: Record<ServarrApp, object[]> = {
  radarr: [
    {
      id: 42,
      title: "Example Upcoming Movie",
      year: 2026,
      inCinemas: "2026-12-12T00:00:00Z",
      digitalRelease: "2027-02-01T00:00:00Z",
      physicalRelease: "2026-12-14T00:00:00Z",
      monitored: true,
      hasFile: false,
    },
    {
      id: 43,
      title: "Unmonitored Movie",
      year: 2026,
      digitalRelease: "2026-12-13T00:00:00Z",
      monitored: false,
      hasFile: false,
    },
  ],
  sonarr: [
    {
      id: 9001,
      seriesId: 7,
      seasonNumber: 2,
      episodeNumber: 5,
      title: "Example Episode",
      airDateUtc: "2026-12-12T02:00:00Z",
      hasFile: true,
      monitored: true,
      series: { id: 7, title: "Example Show" },
    },
  ],
  lidarr: [
    {
      id: 311,
      title: "Example Album",
      albumType: "Album",
      releaseDate: "2026-12-15T00:00:00Z",
      monitored: true,
      statistics: { trackFileCount: 0, trackCount: 10 },
      artist: { artistName: "Example Artist" },
    },
  ],
};

export const LIBRARY: Record<ServarrApp, object[]> = {
  radarr: [
    {
      id: 1,
      title: "A",
      monitored: true,
      hasFile: true,
      sizeOnDisk: 5 * GiB,
      statistics: { movieFileCount: 1, sizeOnDisk: 5 * GiB },
    },
    {
      id: 2,
      title: "B",
      monitored: false,
      hasFile: false,
      sizeOnDisk: 0,
      statistics: { movieFileCount: 0, sizeOnDisk: 0 },
    },
    { id: 3, title: "C", monitored: true, hasFile: true, sizeOnDisk: 3 * GiB },
  ],
  sonarr: [
    {
      id: 1,
      title: "S",
      monitored: true,
      statistics: { episodeFileCount: 10, sizeOnDisk: 20 * GiB },
    },
    {
      id: 2,
      title: "T",
      monitored: true,
      statistics: { episodeFileCount: 5, sizeOnDisk: 10 * GiB },
    },
  ],
  lidarr: [
    {
      id: 1,
      artistName: "X",
      monitored: true,
      statistics: { albumCount: 3, sizeOnDisk: 2 * GiB },
    },
    {
      id: 2,
      artistName: "Y",
      monitored: false,
      statistics: { albumCount: 1, sizeOnDisk: 0 },
    },
  ],
};

const PREFIX: Record<ServarrApp, string> = {
  radarr: "/arr/api/v3",
  sonarr: "/arr/api/v3",
  lidarr: "/arr/api/v1",
};

const LIBRARY_PATH: Record<ServarrApp, string> = {
  radarr: "/movie",
  sonarr: "/series",
  lidarr: "/artist",
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * A fetch stand-in for one app: routes each request by its path to the
 * fixture above. `override` answers first, for failure cases.
 */
export function servarrFetch(
  app: ServarrApp,
  override?: (
    path: string,
    url: URL,
  ) => Response | null | Promise<Response | null>,
) {
  return vi.fn(async (input: URL | string) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(PREFIX[app], "");
    const custom = await override?.(path, url);
    if (custom) return custom;
    switch (path) {
      case "/system/status":
        return json(SYSTEM_STATUS[app]);
      case "/health":
        return json(HEALTH);
      case "/queue/status":
        return json(QUEUE_STATUS[app]);
      case "/queue":
        return json(QUEUE[app]);
      case "/wanted/missing":
        return json(
          missingPage(MISSING[app], Number(url.searchParams.get("pageSize"))),
        );
      case "/calendar":
        return json(CALENDAR[app]);
      case "/diskspace":
        return json(DISKSPACE);
      case LIBRARY_PATH[app]:
        return json(LIBRARY[app]);
      default:
        return new Response("", { status: 404 });
    }
  });
}

/** The paths a fetch mock was called with, relative to the API prefix. */
export function calledPaths(
  app: ServarrApp,
  fetchMock: ReturnType<typeof vi.fn>,
): string[] {
  return fetchMock.mock.calls.map((call) =>
    new URL(String(call[0])).pathname.replace(PREFIX[app], ""),
  );
}
