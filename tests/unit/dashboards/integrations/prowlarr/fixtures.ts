// Prowlarr API answers, shaped like Prowlarr 3.1 (/api/v1) answered on a real
// instance, with every name, URL and value invented. `fields` carries a
// sentinel credential: the tests prove it never reaches a payload.

export const SECRET_SENTINEL = "SECRET-DO-NOT-LEAK";

const indexer = (
  id: number,
  name: string,
  extra: Record<string, unknown> = {},
) => ({
  id,
  name,
  enable: true,
  protocol: "torrent",
  privacy: "public",
  priority: 25,
  indexerUrls: [`https://tracker-${id}.example/`],
  definitionName: "Cardigann",
  fields: [
    { name: "baseUrl", value: `https://tracker-${id}.example/` },
    { name: "apiKey", value: SECRET_SENTINEL },
    { name: "cookie", value: `uid=${SECRET_SENTINEL}` },
  ],
  capabilities: { categories: [{ id: 2000, name: "Movies" }] },
  presets: [],
  tags: [],
  added: "2025-01-01T00:00:00Z",
  ...extra,
});

/** Five indexers: Delta is switched off, Bravo is blocked, Echo is both. */
export const INDEXERS = [
  indexer(1, "Alpha Tracker", { privacy: "private" }),
  indexer(2, "Bravo Index", { privacy: "semiPrivate" }),
  indexer(3, "charlie-nzb", { protocol: "usenet" }),
  indexer(4, "Delta Torrents", { enable: false }),
  indexer(5, "Echo Search", { enable: false, privacy: "private" }),
];

/** Only blocked indexers are listed (GetBlockedProviders()). */
export const INDEXER_STATUS = [
  {
    id: 11,
    indexerId: 2,
    disabledTill: "2026-12-11T12:30:00Z",
    mostRecentFailure: "2026-12-11T11:00:00Z",
    initialFailure: "2026-12-11T09:00:00Z",
  },
  {
    id: 12,
    indexerId: 5,
    disabledTill: "2026-12-11T13:00:00Z",
    mostRecentFailure: "2026-12-11T11:30:00Z",
    initialFailure: "2026-12-11T10:00:00Z",
  },
];

export const INDEXER_STATS = {
  id: 0,
  indexers: [
    {
      indexerId: 1,
      indexerName: "Alpha Tracker",
      averageResponseTime: 640,
      averageGrabResponseTime: 300,
      numberOfQueries: 120,
      numberOfGrabs: 9,
      numberOfRssQueries: 40,
      numberOfAuthQueries: 2,
      numberOfFailedQueries: 4,
      numberOfFailedGrabs: 1,
      numberOfFailedRssQueries: 0,
      numberOfFailedAuthQueries: 0,
    },
    {
      indexerId: 2,
      indexerName: "Bravo Index",
      averageResponseTime: 1800,
      numberOfQueries: 30,
      numberOfGrabs: 0,
      numberOfFailedQueries: 30,
      numberOfFailedGrabs: 0,
    },
  ],
  userAgents: [{ userAgent: "Radarr/6.0", numberOfQueries: 150 }],
  hosts: [{ host: "radarr.lan", numberOfQueries: 150 }],
};

export const HEALTH = [
  {
    id: 1,
    source: "IndexerStatusCheck",
    type: "warning",
    message: "Indexers unavailable due to failures: Bravo Index",
    wikiUrl:
      "https://wiki.servarr.com/prowlarr/system#indexers-are-unavailable-due-to-failures",
  },
  {
    id: 2,
    source: "IndexerDefinitionCheck",
    type: "error",
    message: `Indexers have no definition and will not work: ${"X".repeat(300)}`,
    wikiUrl: "https://wiki.servarr.com/prowlarr/system",
  },
  { id: 3, source: "UpdateCheck", type: "ok", message: "", wikiUrl: null },
  {
    id: 4,
    source: "ApplicationCheck",
    type: "notice",
    message: "An application sync is pending",
    wikiUrl: null,
  },
  {
    id: 5,
    source: "ProxyCheck",
    type: "warning",
    message: "Proxy test failed",
    wikiUrl: null,
  },
];

export const SYSTEM_STATUS = {
  appName: "Prowlarr",
  instanceName: "Prowlarr",
  version: "3.1.0.5799",
  urlBase: "/prowlarr",
  authentication: "external",
};
