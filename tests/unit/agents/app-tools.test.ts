import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppIntegration } from "@/generated/prisma/client";

// The five read-only app tools (slice A1) through the real foundation — tool ->
// connection client -> TTL cache -> integrationFetch -> SSRF guard — with only
// the edges mocked: the database (getResolved), the network (global fetch) and
// DNS. No live app is contacted.

vi.mock("node:dns", () => ({ lookup: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/services/app-connections", () => ({ getResolved: vi.fn() }));

import {
  APP_TOOL_CATALOG,
  type RunAppConnection,
} from "@/lib/agents/integrations/catalog";
import { MAX_ASSISTANT_ACCESS } from "@/lib/agents/app-access";
import type { AgentToolBinding, AgentToolContext } from "@/lib/agents/tools";
import {
  clearIntegrationState,
  createConnectionClient,
  type ResolvedConnection,
} from "@/lib/dashboards/integrations/core/client";
import {
  clearRejectedLogins,
  fetchMaindata,
} from "@/lib/dashboards/integrations/qbittorrent/client";
import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import { getQueue } from "@/lib/dashboards/integrations/servarr/client";
import { getResolved } from "@/lib/services/app-connections";

const BASE: Omit<ResolvedConnection, "id" | "app" | "label" | "secret"> = {
  workspaceId: "ws-1",
  baseUrl: "http://app.lan:1234",
  publicUrl: null,
  allowInsecureTls: false,
  revision: 1,
};

const CONNECTIONS: Record<string, ResolvedConnection> = {
  "c-seerr": {
    ...BASE,
    id: "c-seerr",
    app: "SEERR",
    label: "Requests",
    secret: { apiKey: "SEERRKEY" },
  },
  "c-radarr": {
    ...BASE,
    id: "c-radarr",
    app: "RADARR",
    label: "Movies",
    secret: { apiKey: "RADARRKEY" },
  },
  "c-sonarr": {
    ...BASE,
    id: "c-sonarr",
    app: "SONARR",
    label: "Shows",
    secret: { apiKey: "SONARRKEY" },
  },
  "c-lidarr": {
    ...BASE,
    id: "c-lidarr",
    app: "LIDARR",
    label: "Music",
    secret: { apiKey: "LIDARRKEY" },
  },
  "c-qbit": {
    ...BASE,
    id: "c-qbit",
    app: "QBITTORRENT",
    label: "Torrents",
    secret: { apiKey: "QBITKEY" },
  },
  "c-qbit-pw": {
    ...BASE,
    id: "c-qbit-pw",
    app: "QBITTORRENT",
    label: "Torrents (password)",
    secret: { username: "admin", password: "hunter2" },
  },
};

const CTX: AgentToolContext = {
  workspaceId: "ws-1",
  scopes: ["apps:read"],
  tokenId: "t",
  tokenName: "t",
  runId: "r",
  agentId: "a",
  leaseToken: "l",
};

/** Binds one catalogue tool for a run holding `ids`, like resolve.ts does. */
function bind(name: string, ids: string[]): AgentToolBinding {
  const definition = APP_TOOL_CATALOG.find((tool) => tool.name === name);
  if (!definition) throw new Error(`no tool ${name}`);
  const connections: RunAppConnection[] = ids.map((id) => ({
    id,
    app: CONNECTIONS[id].app,
    label: CONNECTIONS[id].label,
    access: "READ",
  }));
  const eligible = connections.filter((c) => definition.apps.includes(c.app));
  return definition.bind(eligible);
}

interface ToolBody {
  [key: string]: unknown;
  error?: string;
  app?: string;
  total?: number;
  totalResults?: number;
  results?: unknown[];
  torrents?: unknown[];
  seasons?: unknown[];
}

async function call(name: string, ids: string[], args: unknown) {
  const result = await bind(name, ids).invoke(args, CTX);
  const text = result.content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("");
  return { result, text, body: JSON.parse(text) as ToolBody };
}

const json = (body: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

type Route = (url: URL) => Response | Promise<Response>;
let routes: Record<string, Route>;
let fetchMock: ReturnType<typeof vi.fn>;
const getResolvedMock = vi.mocked(getResolved);

type FetchCall = [URL, { method?: string; headers: Record<string, string> }];
const calls = () => fetchMock.mock.calls as FetchCall[];

// ---- fixtures: upstream documents full of what must not leave -----------------

const LEAK = {
  email: "leak@example.com",
  plexToken: "PLEXTOKEN-LEAK",
  apiKey: "APIKEY-LEAK",
};
const LEAK_NEEDLES = [
  "email",
  "plexToken",
  "apiKey",
  "leak@example.com",
  "PLEXTOKEN-LEAK",
  "APIKEY-LEAK",
  "plex.lan",
  "ratingKey",
];

const MEDIA_INFO = {
  id: 9,
  tmdbId: 438631,
  status: 5,
  plexUrl: "http://plex.lan/secret",
  ratingKey: "rk-1",
  requests: [
    { id: 1, requestedBy: { id: 2, displayName: LEAK.email, ...LEAK } },
  ],
  seasons: [
    { id: 1, seasonNumber: 1, status: 5 },
    { id: 2, seasonNumber: 2, status: 3 },
    { id: 3, seasonNumber: "x", status: 3 },
  ],
};

const SEARCH_PAGE = {
  page: 1,
  totalPages: 1,
  totalResults: 14,
  results: [
    {
      id: 438631,
      mediaType: "movie",
      title: "Dune",
      releaseDate: "2021-09-15",
      mediaInfo: MEDIA_INFO,
    },
    {
      id: 90228,
      mediaType: "tv",
      name: "Dune: Prophecy",
      firstAirDate: "2024-11-17",
    },
    { id: 5, mediaType: "person", name: "Someone", mediaInfo: MEDIA_INFO },
    { id: 6, mediaType: "collection", name: "Dune collection" },
  ],
};

const MOVIE_DOC = {
  id: 438631,
  title: "Dune",
  releaseDate: "2021-09-15",
  credits: { cast: [LEAK] },
  mediaInfo: MEDIA_INFO,
};

const TV_DOC = {
  id: 1399,
  name: "Some Show",
  firstAirDate: "2011-04-17",
  // The TMDB season list: not availability.
  seasons: [{ seasonNumber: 1, name: "Season 1" }],
  mediaInfo: MEDIA_INFO,
};

const REQUEST_PAGE = {
  pageInfo: { pages: 1, pageSize: 10, results: 1, page: 1 },
  results: [
    {
      id: 301,
      status: 2,
      type: "movie",
      is4k: false,
      createdAt: "2026-12-10T20:00:00.000Z",
      media: { tmdbId: 603, mediaType: "movie", status: 3, downloadStatus: [] },
      requestedBy: { id: 4, displayName: LEAK.email, ...LEAK },
    },
  ],
};

const RADARR_QUEUE = {
  totalRecords: 12,
  records: [
    {
      id: 1,
      downloadId: "D1",
      title: "Dune.2021.2160p.WEB",
      status: "downloading",
      size: 1000,
      sizeleft: 250,
      estimatedCompletionTime: "2026-12-12T20:00:00Z",
      downloadClient: "qBit-internal",
      outputPath: "/downloads/internal/dune",
      errorMessage: "Disk almost full",
      movie: { title: "Dune", year: 2021 },
    },
  ],
};

const MAINDATA = {
  server_state: { connection_status: "connected", external_ip: "203.0.113.9" },
  torrents: {
    hashA: {
      name: "slow",
      progress: 0.5,
      state: "downloading",
      eta: 100,
      dlspeed: 10,
      save_path: "/secret/path",
      magnet_uri: "magnet:?xt=urn:btih:x",
      tracker: "http://tracker.lan/announce",
    },
    hashB: {
      name: "fast",
      progress: 0.1,
      state: "downloading",
      eta: 8_640_000,
      dlspeed: 5000,
      save_path: "/secret/path",
    },
    hashC: { name: "idle-b", progress: 1, state: "stalledUP", dlspeed: 0 },
    hashD: { name: "idle-a", progress: 1, state: "stalledUP", dlspeed: 0 },
  },
};

beforeEach(() => {
  clearIntegrationState();
  clearRejectedLogins();
  routes = {
    "/api/v1/search": () => json(SEARCH_PAGE),
    "/api/v1/movie/438631": () => json(MOVIE_DOC),
    "/api/v1/tv/1399": () => json(TV_DOC),
    "/api/v1/request": () => json(REQUEST_PAGE),
    "/api/v3/queue": () => json(RADARR_QUEUE),
    "/api/v1/queue": () => json({ totalRecords: 0, records: [] }),
    "/api/v2/sync/maindata": () => json(MAINDATA),
    "/api/v2/auth/login": () =>
      new Response(null, {
        status: 204,
        headers: { "set-cookie": "SID=s-1; HttpOnly; path=/" },
      }),
  };
  getResolvedMock.mockReset();
  getResolvedMock.mockImplementation(async (workspaceId, id) =>
    workspaceId === "ws-1" ? (CONNECTIONS[id] ?? null) : null,
  );
  fetchMock = vi.fn(async (url: URL) => {
    const handler = routes[new URL(String(url)).pathname];
    return handler
      ? handler(new URL(String(url)))
      : new Response("nope", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("request shape", () => {
  it("seerr_media_search encodes the query with %20 and the punctuation", async () => {
    const { body } = await call("seerr_media_search", ["c-seerr"], {
      connectionId: "c-seerr",
      query: "  Dune (2021)!  ",
    });
    expect(calls()).toHaveLength(1);
    const [url, init] = calls()[0];
    expect(url.pathname).toBe("/api/v1/search");
    expect(url.search).toBe("?query=Dune%20%282021%29%21&page=1");
    expect(init.method).toBe("GET");
    expect(init.headers["X-Api-Key"]).toBe("SEERRKEY");
    expect(body.totalResults).toBe(14);
  });

  it("encodes * and a literal + unambiguously", async () => {
    await call("seerr_media_search", ["c-seerr"], {
      connectionId: "c-seerr",
      query: "a*b+c",
    });
    expect(calls()[0][0].search).toBe("?query=a%2Ab%2Bc&page=1");
  });

  it("seerr_media_status reads /movie/{id} and /tv/{id}", async () => {
    await call("seerr_media_status", ["c-seerr"], {
      connectionId: "c-seerr",
      mediaType: "movie",
      tmdbId: 438631,
    });
    await call("seerr_media_status", ["c-seerr"], {
      connectionId: "c-seerr",
      mediaType: "tv",
      tmdbId: 1399,
    });
    expect(calls().map(([url]) => url.pathname + url.search)).toEqual([
      "/api/v1/movie/438631",
      "/api/v1/tv/1399",
    ]);
  });

  it("seerr_requests_list asks for one page with the widget's defaults", async () => {
    await call("seerr_requests_list", ["c-seerr"], { connectionId: "c-seerr" });
    expect(calls()[0][0].pathname + calls()[0][0].search).toBe(
      "/api/v1/request?take=10&skip=0&sort=added&filter=all",
    );
  });

  it.each([
    ["c-radarr", "/api/v3/queue"],
    ["c-sonarr", "/api/v3/queue"],
    ["c-lidarr", "/api/v1/queue"],
  ])("arr_queue_list on %s reads %s", async (id, path) => {
    const { body } = await call("arr_queue_list", [id], { connectionId: id });
    expect(calls()).toHaveLength(1);
    const [url, init] = calls()[0];
    expect(url.pathname).toBe(path);
    expect(url.searchParams.get("pageSize")).toBe("10");
    expect(url.searchParams.get("sortKey")).toBe("timeleft");
    expect(init.method).toBe("GET");
    expect(body.app).toBe(id.replace("c-", ""));
  });

  it("qbittorrent_torrents_list in key mode makes one GET and no login", async () => {
    await call("qbittorrent_torrents_list", ["c-qbit"], {
      connectionId: "c-qbit",
    });
    expect(
      calls().map(([url, init]) => `${init.method} ${url.pathname}`),
    ).toEqual(["GET /api/v2/sync/maindata"]);
    expect(calls()[0][0].search).toBe("?rid=0");
    expect(calls()[0][1].headers.Authorization).toBe("Bearer QBITKEY");
  });

  it("every request is a GET; qBittorrent's login is the only POST (password mode)", async () => {
    await call("qbittorrent_torrents_list", ["c-qbit-pw"], {
      connectionId: "c-qbit-pw",
    });
    expect(
      calls().map(([url, init]) => `${init.method} ${url.pathname}`),
    ).toEqual(["POST /api/v2/auth/login", "GET /api/v2/sync/maindata"]);
    expect(calls()[1][1].headers.Cookie).toBe("SID=s-1");
  });

  it("every other tool only ever sends GET", async () => {
    await call("seerr_media_search", ["c-seerr"], {
      connectionId: "c-seerr",
      query: "dune",
    });
    await call("seerr_media_status", ["c-seerr"], {
      connectionId: "c-seerr",
      mediaType: "movie",
      tmdbId: 438631,
    });
    await call("seerr_requests_list", ["c-seerr"], { connectionId: "c-seerr" });
    await call("arr_queue_list", ["c-radarr"], { connectionId: "c-radarr" });
    expect(calls().length).toBe(4);
    expect(calls().every(([, init]) => init.method === "GET")).toBe(true);
  });
});

describe("output shapes", () => {
  it("seerr_media_search keeps movie and tv rows only, narrowed", async () => {
    const { body } = await call("seerr_media_search", ["c-seerr"], {
      connectionId: "c-seerr",
      query: "dune",
    });
    expect(body).toEqual({
      totalResults: 14,
      results: [
        {
          mediaType: "movie",
          tmdbId: 438631,
          title: "Dune",
          year: 2021,
          status: "AVAILABLE",
        },
        {
          mediaType: "tv",
          tmdbId: 90228,
          title: "Dune: Prophecy",
          year: 2024,
          status: "UNKNOWN",
        },
      ],
    });
  });

  it("seerr_media_search returns at most 10 rows", async () => {
    routes["/api/v1/search"] = () =>
      json({
        totalResults: 30,
        results: Array.from({ length: 30 }, (_, i) => ({
          id: i + 1,
          mediaType: "movie",
          title: `T${i}`,
        })),
      });
    const { body } = await call("seerr_media_search", ["c-seerr"], {
      connectionId: "c-seerr",
      query: "t",
    });
    expect(body.results).toHaveLength(10);
    expect(body.totalResults).toBe(30);
  });

  it("seerr_media_search is cached per lower-cased query", async () => {
    const args = { connectionId: "c-seerr" };
    await call("seerr_media_search", ["c-seerr"], { ...args, query: "Dune" });
    await call("seerr_media_search", ["c-seerr"], { ...args, query: " dune " });
    expect(calls()).toHaveLength(1);
  });

  it("seerr_media_status for a movie", async () => {
    const { body } = await call("seerr_media_status", ["c-seerr"], {
      connectionId: "c-seerr",
      mediaType: "movie",
      tmdbId: 438631,
    });
    expect(body).toEqual({
      mediaType: "movie",
      tmdbId: 438631,
      title: "Dune",
      year: 2021,
      status: "AVAILABLE",
    });
  });

  it("seerr_media_status for a series lists mediaInfo seasons, not TMDB's", async () => {
    const { body } = await call("seerr_media_status", ["c-seerr"], {
      connectionId: "c-seerr",
      mediaType: "tv",
      tmdbId: 1399,
    });
    expect(body.seasons).toEqual([
      { seasonNumber: 1, status: "AVAILABLE" },
      { seasonNumber: 2, status: "PROCESSING" },
    ]);
  });

  it("seerr_media_status without mediaInfo is UNKNOWN, not an error", async () => {
    routes["/api/v1/tv/1399"] = () =>
      json({ id: 1399, name: "New Show", firstAirDate: "2030-01-01" });
    const { body, result } = await call("seerr_media_status", ["c-seerr"], {
      connectionId: "c-seerr",
      mediaType: "tv",
      tmdbId: 1399,
    });
    expect(result.isError).toBeUndefined();
    expect(body).toMatchObject({ status: "UNKNOWN", seasons: [] });
  });

  it("seerr_media_status is not cached", async () => {
    const args = {
      connectionId: "c-seerr",
      mediaType: "movie",
      tmdbId: 438631,
    };
    await call("seerr_media_status", ["c-seerr"], args);
    await call("seerr_media_status", ["c-seerr"], args);
    expect(calls()).toHaveLength(2);
  });

  it("a 404 from seerr_media_status is MEDIA_NOT_FOUND", async () => {
    routes["/api/v1/movie/438631"] = () => json({ message: "Not found" }, 404);
    const { body, result } = await call("seerr_media_status", ["c-seerr"], {
      connectionId: "c-seerr",
      mediaType: "movie",
      tmdbId: 438631,
    });
    expect(result.isError).toBe(true);
    expect(body).toEqual({ error: "MEDIA_NOT_FOUND" });
  });

  it("an upstream 500 from seerr_media_status is MEDIA_LOOKUP_FAILED", async () => {
    routes["/api/v1/movie/438631"] = () =>
      json({ message: "Unable to retrieve movie." }, 500);
    const { body, result } = await call("seerr_media_status", ["c-seerr"], {
      connectionId: "c-seerr",
      mediaType: "movie",
      tmdbId: 438631,
    });
    expect(result.isError).toBe(true);
    expect(body).toEqual({ error: "MEDIA_LOOKUP_FAILED" });
  });

  it("seerr_requests_list has names, no requester", async () => {
    const { body } = await call("seerr_requests_list", ["c-seerr"], {
      connectionId: "c-seerr",
      filter: "pending",
      sort: "modified",
    });
    expect(calls()[0][0].search).toContain("filter=pending");
    expect(calls()[0][0].search).toContain("sort=modified");
    expect(body).toEqual({
      total: 1,
      requests: [
        {
          id: 301,
          status: "APPROVED",
          mediaType: "movie",
          tmdbId: 603,
          is4k: false,
          requestedAt: "2026-12-10T20:00:00.000Z",
          mediaStatus: "PROCESSING",
          downloading: false,
        },
      ],
    });
  });

  it("arr_queue_list drops paths and download-client internals", async () => {
    const { body, text } = await call("arr_queue_list", ["c-radarr"], {
      connectionId: "c-radarr",
    });
    expect(body).toEqual({
      app: "radarr",
      total: 12,
      items: [
        {
          title: "Dune",
          code: null,
          subtitle: "2021",
          state: "downloading",
          progressPercent: 75,
          etaAt: "2026-12-12T20:00:00.000Z",
          message: "Disk almost full",
        },
      ],
    });
    expect(text).not.toContain("/downloads");
    expect(text).not.toContain("qBit-internal");
  });

  it("arr_queue_list redacts absolute paths in messages, keeping the words", async () => {
    routes["/api/v3/queue"] = () =>
      json({
        totalRecords: 2,
        records: [
          {
            id: 1,
            downloadId: "A",
            status: "completed",
            trackedDownloadStatus: "warning",
            trackedDownloadState: "importBlocked",
            statusMessages: [
              {
                title: "x",
                messages: [
                  "No files found are eligible for import in /data/downloads/x and/or y",
                ],
              },
            ],
            movie: { title: "A", year: 2000 },
          },
          {
            id: 2,
            downloadId: "B",
            status: "failed",
            errorMessage:
              "Import failed, path does not exist: C:\\media\\Movies\\B",
            movie: { title: "B", year: 2001 },
          },
        ],
      });
    const { text } = await call("arr_queue_list", ["c-radarr"], {
      connectionId: "c-radarr",
    });
    expect(text).not.toContain("/data/downloads");
    expect(text).not.toContain("media");
    expect(text).not.toContain("Movies");
    expect(text).toContain(
      "No files found are eligible for import in <path> and/or y",
    );
    expect(text).toContain("Import failed, path does not exist: <path>");
  });

  it("qbittorrent_torrents_list sorts by speed then name and narrows", async () => {
    const { body, text } = await call("qbittorrent_torrents_list", ["c-qbit"], {
      connectionId: "c-qbit",
    });
    expect(body.total).toBe(4);
    expect(body.torrents).toEqual([
      {
        name: "fast",
        progress: 0.1,
        state: "downloading",
        eta: null,
        dlspeed: 5000,
      },
      {
        name: "slow",
        progress: 0.5,
        state: "downloading",
        eta: 100,
        dlspeed: 10,
      },
      {
        name: "idle-a",
        progress: 1,
        state: "stalledUpload",
        eta: null,
        dlspeed: 0,
      },
      {
        name: "idle-b",
        progress: 1,
        state: "stalledUpload",
        eta: null,
        dlspeed: 0,
      },
    ]);
    for (const secret of [
      "/secret/path",
      "magnet:",
      "tracker.lan",
      "203.0.113.9",
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it("qbittorrent_torrents_list returns at most 20", async () => {
    routes["/api/v2/sync/maindata"] = () =>
      json({
        server_state: {},
        torrents: Object.fromEntries(
          Array.from({ length: 30 }, (_, i) => [`h${i}`, { name: `n${i}` }]),
        ),
      });
    const { body } = await call("qbittorrent_torrents_list", ["c-qbit"], {
      connectionId: "c-qbit",
    });
    expect(body.torrents).toHaveLength(20);
    expect(body.total).toBe(30);
  });
});

describe("payload scan", () => {
  const cases: [string, string[], unknown][] = [
    [
      "seerr_media_search",
      ["c-seerr"],
      { connectionId: "c-seerr", query: "dune" },
    ],
    [
      "seerr_media_status",
      ["c-seerr"],
      { connectionId: "c-seerr", mediaType: "movie", tmdbId: 438631 },
    ],
    [
      "seerr_media_status",
      ["c-seerr"],
      { connectionId: "c-seerr", mediaType: "tv", tmdbId: 1399 },
    ],
    ["seerr_requests_list", ["c-seerr"], { connectionId: "c-seerr" }],
  ];

  it.each(cases)("%s leaks no email, token or key", async (name, ids, args) => {
    const { text } = await call(name, ids, args);
    expect(text.length).toBeGreaterThan(10);
    for (const needle of LEAK_NEEDLES) expect(text).not.toContain(needle);
  });
});

describe("argument and connection guards", () => {
  const BAD: [string, unknown][] = [
    ["empty args", {}],
    ["a foreign connection id", { connectionId: "c-other", query: "dune" }],
    ["an empty query", { connectionId: "c-seerr", query: "   " }],
    ["a long query", { connectionId: "c-seerr", query: "x".repeat(101) }],
    ["an unknown field", { connectionId: "c-seerr", query: "a", extra: 1 }],
    ["a non-object", "c-seerr"],
  ];

  it.each(BAD)(
    "%s is INVALID_ARGUMENTS before any read or fetch",
    async (_n, args) => {
      const { body, result } = await call(
        "seerr_media_search",
        ["c-seerr"],
        args,
      );
      expect(result.isError).toBe(true);
      expect(body).toEqual({ error: "INVALID_ARGUMENTS" });
      expect(getResolvedMock).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("rejects a bad tmdbId, mediaType and filter", async () => {
    for (const args of [
      { connectionId: "c-seerr", mediaType: "movie", tmdbId: 0 },
      { connectionId: "c-seerr", mediaType: "movie", tmdbId: 1.5 },
      { connectionId: "c-seerr", mediaType: "person", tmdbId: 1 },
    ]) {
      const { body } = await call("seerr_media_status", ["c-seerr"], args);
      expect(body).toEqual({ error: "INVALID_ARGUMENTS" });
    }
    const { body } = await call("seerr_requests_list", ["c-seerr"], {
      connectionId: "c-seerr",
      filter: "declined",
    });
    expect(body).toEqual({ error: "INVALID_ARGUMENTS" });
    expect(getResolvedMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a connection id bound to another tool's app is foreign too", async () => {
    // c-radarr is bound for arr_queue_list, not for the Seerr tool.
    const { body } = await call("seerr_media_search", ["c-seerr", "c-radarr"], {
      connectionId: "c-radarr",
      query: "dune",
    });
    expect(body).toEqual({ error: "INVALID_ARGUMENTS" });
    expect(getResolvedMock).not.toHaveBeenCalled();
  });

  it("a connection that is another app's is CONNECTION_NOT_FOUND, no fetch", async () => {
    getResolvedMock.mockResolvedValue(CONNECTIONS["c-radarr"]);
    const { body, result } = await call("seerr_media_search", ["c-seerr"], {
      connectionId: "c-seerr",
      query: "dune",
    });
    expect(result.isError).toBe(true);
    expect(body).toEqual({ error: "CONNECTION_NOT_FOUND" });
    expect(getResolvedMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a connection missing in this workspace is CONNECTION_NOT_FOUND", async () => {
    getResolvedMock.mockResolvedValue(null);
    const { body } = await call("arr_queue_list", ["c-radarr"], {
      connectionId: "c-radarr",
    });
    expect(body).toEqual({ error: "CONNECTION_NOT_FOUND" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("an error while reading the connection is a bare code", async () => {
    getResolvedMock.mockRejectedValue(
      new IntegrationError("CREDENTIALS_UNAVAILABLE"),
    );
    const { body, result } = await call("arr_queue_list", ["c-radarr"], {
      connectionId: "c-radarr",
    });
    expect(result.isError).toBe(true);
    expect(body).toEqual({ error: "CREDENTIALS_UNAVAILABLE" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("always reads the connection in the run's workspace", async () => {
    await call("arr_queue_list", ["c-radarr"], { connectionId: "c-radarr" });
    expect(getResolvedMock).toHaveBeenCalledWith("ws-1", "c-radarr");
  });

  it("an IntegrationError shows its code and the label, never the address", async () => {
    routes["/api/v1/search"] = () => json({ message: "denied" }, 401);
    const { body, text } = await call("seerr_media_search", ["c-seerr"], {
      connectionId: "c-seerr",
      query: "dune",
    });
    expect(body).toEqual({ error: "AUTH_FAILED", connection: "Requests" });
    expect(text).not.toContain("app.lan");
    expect(text).not.toContain("1234");
  });

  it("an unreachable app gives a code, not the network error", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed app.lan:1234"));
    const { body, text } = await call("arr_queue_list", ["c-radarr"], {
      connectionId: "c-radarr",
    });
    expect(body.error).toBe("UNREACHABLE");
    expect(text).not.toContain("app.lan");
  });
});

describe("bound definitions", () => {
  const enumOf = (binding: AgentToolBinding) =>
    (
      binding.definition.inputSchema.properties as Record<
        string,
        { enum: string[] }
      >
    ).connectionId.enum.sort();

  it("lists exactly the bound ids, required, with their labels", () => {
    const binding = bind("arr_queue_list", ["c-radarr", "c-sonarr", "c-seerr"]);
    expect(enumOf(binding)).toEqual(["c-radarr", "c-sonarr"]);
    expect(binding.definition.inputSchema.required).toContain("connectionId");
    expect(binding.definition.description).toMatch(
      /Connections: c-radarr = Movies; c-sonarr = Shows$/,
    );
    expect(binding.scope).toBe("apps:read");
    expect(binding.readOnly).toBe(true);
  });

  it("builds the schema per run: two binds never share a connection list", () => {
    const first = bind("arr_queue_list", ["c-radarr"]);
    const second = bind("arr_queue_list", ["c-lidarr"]);
    expect(enumOf(first)).toEqual(["c-radarr"]);
    expect(enumOf(second)).toEqual(["c-lidarr"]);
    expect(first.definition.description).not.toContain("Music");
    expect(second.definition.description).not.toContain("Movies");
  });

  it("is read-only and in the apps:read scope for every read tool", () => {
    for (const tool of APP_TOOL_CATALOG.filter((t) => t.access === "READ")) {
      const app = tool.apps[0];
      const id = Object.keys(CONNECTIONS).find(
        (key) => CONNECTIONS[key].app === app,
      )!;
      const binding = bind(tool.name, [id]);
      expect(tool.access).toBe("READ");
      expect(binding.scope).toBe("apps:read");
      expect(binding.readOnly).toBe(true);
      expect(binding.name).toBe(tool.name);
      expect(binding.definition.name).toBe(tool.name);
    }
  });
});

describe("shared cache with the widget", () => {
  it("arr_queue_list after a widget-style cached read makes one fetch", async () => {
    const client = createConnectionClient(CONNECTIONS["c-radarr"]);
    await client.cached("queue", () => getQueue(client, "radarr"), {
      successTtlMs: 30_000,
      errorTtlMs: 30_000,
    });
    await call("arr_queue_list", ["c-radarr"], { connectionId: "c-radarr" });
    expect(calls()).toHaveLength(1);
  });

  it("qbittorrent_torrents_list reuses the widget's maindata entry", async () => {
    const client = createConnectionClient(CONNECTIONS["c-qbit"]);
    await client.cached("maindata", () => fetchMaindata(client), {
      successTtlMs: 15_000,
    });
    await call("qbittorrent_torrents_list", ["c-qbit"], {
      connectionId: "c-qbit",
    });
    expect(calls()).toHaveLength(1);
  });

  it("seerr_requests_list reuses the widget's request cache entry", async () => {
    const { loadRequests } =
      await import("@/lib/dashboards/integrations/seerr/client");
    const client = createConnectionClient(CONNECTIONS["c-seerr"]);
    await loadRequests(client, "all", "added");
    await call("seerr_requests_list", ["c-seerr"], { connectionId: "c-seerr" });
    expect(calls()).toHaveLength(1);
  });
});

describe("catalogue invariants", () => {
  const rank = { NONE: 0, READ: 1, WRITE: 2 } as const;

  it("has the five read tools, and Seerr's write tool", () => {
    expect(
      APP_TOOL_CATALOG.filter((tool) => tool.access === "WRITE").map(
        (tool) => tool.name,
      ),
    ).toEqual(["seerr_request_create"]);
    expect(
      APP_TOOL_CATALOG.filter((tool) => tool.access === "READ")
        .map((tool) => tool.name)
        .sort(),
    ).toEqual([
      "arr_queue_list",
      "qbittorrent_torrents_list",
      "seerr_media_search",
      "seerr_media_status",
      "seerr_requests_list",
    ]);
  });

  it("every app of a tool has a ceiling covering the tool's access", () => {
    for (const tool of APP_TOOL_CATALOG) {
      for (const app of tool.apps) {
        expect(rank[MAX_ASSISTANT_ACCESS[app]]).toBeGreaterThanOrEqual(
          rank[tool.access],
        );
      }
    }
  });

  it("every app with a ceiling above NONE has at least one tool", () => {
    const covered = new Set<AppIntegration>(
      APP_TOOL_CATALOG.flatMap((tool) => [...tool.apps]),
    );
    for (const [app, ceiling] of Object.entries(MAX_ASSISTANT_ACCESS)) {
      if (ceiling !== "NONE")
        expect(covered.has(app as AppIntegration)).toBe(true);
    }
  });

  it("every app whose ceiling is WRITE has at least one WRITE tool", () => {
    const writeApps = Object.entries(MAX_ASSISTANT_ACCESS)
      .filter(([, ceiling]) => ceiling === "WRITE")
      .map(([app]) => app);
    expect(writeApps).toEqual(["SEERR"]);
    for (const app of writeApps) {
      expect(
        APP_TOOL_CATALOG.some(
          (tool) =>
            tool.access === "WRITE" &&
            tool.apps.includes(app as AppIntegration),
        ),
      ).toBe(true);
    }
  });
});
