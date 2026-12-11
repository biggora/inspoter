import type {
  ServarrApp,
  ServarrPayload,
} from "@/lib/dashboards/integrations/servarr/types";

// Tile payloads for the render tests, as the resolver produces them: the
// default widget (counters, health, queue) and every section at once.

export function defaultPayload(app: ServarrApp): ServarrPayload {
  return {
    app,
    appUrl: "https://arr.example.test",
    sections: ["stats", "health", "queue"],
    statKeys: ["missing", "queued"],
    stats: {
      missing: 1234,
      queued: 3,
      queueAttention: "warning",
      library: null,
      libraryPending: false,
    },
    health: {
      errors: 0,
      warnings: 1,
      notices: 0,
      items: [
        {
          type: "warning",
          source: "IndexerLongTermStatusCheck",
          message: "Indexers unavailable due to failures: ExampleTracker",
        },
      ],
    },
    queue: {
      items: [
        {
          id: 1,
          title: "Example Title",
          code: app === "sonarr" ? "S02" : null,
          subtitle: app === "sonarr" ? null : "Example Subtitle",
          recordCount: app === "sonarr" ? 3 : 1,
          progressPercent: 42.5,
          sizeBytes: 1000,
          sizeLeftBytes: 575,
          etaAt: null,
          state: "downloading",
          attention: "none",
          message: null,
          downloadClient: "qBittorrent",
        },
        {
          id: 2,
          title: "Stalled Title",
          code: null,
          subtitle: null,
          recordCount: 1,
          progressPercent: null,
          sizeBytes: 0,
          sizeLeftBytes: 0,
          etaAt: null,
          state: "queued",
          attention: "warning",
          message: "No connections",
          downloadClient: "qBittorrent",
        },
      ],
      hiddenRecordCount: 2,
    },
    upcoming: null,
    disk: null,
    failed: {},
  };
}

/** The smallest useful tile: one counter. */
export function minimalPayload(app: ServarrApp): ServarrPayload {
  return {
    ...defaultPayload(app),
    sections: ["stats"],
    statKeys: ["missing"],
    health: null,
    queue: null,
  };
}

export function fullPayload(app: ServarrApp): ServarrPayload {
  const dateKind =
    app === "radarr"
      ? "digitalRelease"
      : app === "sonarr"
        ? "airDate"
        : "releaseDate";
  return {
    ...defaultPayload(app),
    sections: ["stats", "health", "queue", "upcoming", "disk"],
    statKeys: ["missing", "queued", "library", "monitored", "sizeOnDisk"],
    stats: {
      missing: null,
      queued: 0,
      queueAttention: "none",
      library: { total: 24, monitored: 20, sizeOnDiskBytes: 5 * 1024 ** 4 },
      libraryPending: false,
    },
    health: { errors: 0, warnings: 0, notices: 0, items: [] },
    queue: { items: [], hiddenRecordCount: 0 },
    upcoming: {
      windowDays: 7,
      items: [
        {
          key: "9:x",
          title: "Coming Soon",
          code: app === "sonarr" ? "S01E02" : null,
          subtitle: "Detail",
          date: "2026-12-14T00:00:00.000Z",
          dateKind,
          hasFile: true,
        },
      ],
    },
    disk: [
      {
        path: "/data",
        label: null,
        freeBytes: 4 * 1024 ** 4,
        totalBytes: 6 * 1024 ** 4,
      },
    ],
    failed: { missing: "TIMEOUT" },
  };
}
