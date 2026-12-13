import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// seerr_request_create and its write wrapper (slice A2, phase 1) through the
// real foundation — tool -> client -> integrationFetch -> SSRF guard — with only
// the edges mocked: the database, the network (global fetch) and DNS. No live
// app is contacted.

vi.mock("node:dns", () => ({ lookup: vi.fn() }));

const { findSteps, findConnection, recordActivity } = vi.hoisted(() => ({
  findSteps: vi.fn(),
  findConnection: vi.fn(),
  recordActivity: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  db: {
    agentRunStep: { findMany: findSteps },
    appConnection: { findFirst: findConnection },
  },
}));
vi.mock("@/lib/services/activity", () => ({ recordActivity }));
vi.mock("@/lib/services/app-connections", () => ({ getResolved: vi.fn() }));

import { APP_TOOL_CATALOG } from "@/lib/agents/integrations/catalog";
import { APP_WRITE_CALLS_PER_RUN } from "@/lib/agents/integrations/apps/write";
import type { AgentToolContext } from "@/lib/agents/tools";
import {
  clearIntegrationState,
  type ResolvedConnection,
} from "@/lib/dashboards/integrations/core/client";
import { assertNotLatched } from "@/lib/dashboards/integrations/core/auth-latch";
import { sessionKey } from "@/lib/dashboards/integrations/core/session";
import { getResolved } from "@/lib/services/app-connections";

const CONNECTION: ResolvedConnection = {
  id: "c-seerr",
  workspaceId: "ws-1",
  app: "SEERR",
  label: "Requests",
  baseUrl: "http://seerr.lan:5055",
  publicUrl: null,
  allowInsecureTls: false,
  revision: 1,
  secret: { apiKey: "SEERRKEY" },
};

const CTX: AgentToolContext = {
  workspaceId: "ws-1",
  scopes: ["apps:read", "apps:write"],
  tokenId: "agent:run-1",
  tokenName: "Media agent",
  runId: "run-1",
  agentId: "a",
  leaseToken: "l",
};

const tool = APP_TOOL_CATALOG.find((t) => t.name === "seerr_request_create")!;
const binding = tool.bind([
  { id: "c-seerr", app: "SEERR", label: "Requests", access: "WRITE" },
]);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

let fetchMock: ReturnType<typeof vi.fn>;
let routes: Record<string, () => Response | Promise<Response>>;
type FetchCall = [URL, { method?: string; body?: string }];
const calls = () => fetchMock.mock.calls as FetchCall[];
const posts = () => calls().filter(([, init]) => init.method === "POST");

interface Body {
  [key: string]: unknown;
}

async function call(args: unknown) {
  const result = await binding.invoke(args, CTX);
  const text = result.content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("");
  return { result, text, body: JSON.parse(text) as Body };
}

const MOVIE = { connectionId: "c-seerr", mediaType: "movie", tmdbId: 438631 };
const TV = {
  connectionId: "c-seerr",
  mediaType: "tv",
  tmdbId: 90228,
  seasons: [2, 1],
};

const LEAK = {
  email: "leak@example.com",
  plexToken: "PLEXTOKEN-LEAK",
  apiKey: "APIKEY-LEAK",
};

const mediaDoc = (status?: number, extra: Body = {}) => ({
  id: 1,
  title: "Dune",
  name: "Dune: Prophecy",
  releaseDate: "2021-09-15",
  firstAirDate: "2024-11-17",
  mediaInfo: status === undefined ? undefined : { status, ...extra },
});

const CREATED = {
  id: 77,
  status: 2,
  type: "tv",
  seasons: [
    { id: 1, seasonNumber: 1, status: 2 },
    { id: 2, seasonNumber: 3, status: 2 },
  ],
  requestedBy: { id: 4, displayName: LEAK.email, ...LEAK },
  media: { plexUrl: "http://plex.lan/secret", ratingKey: "rk-1" },
};

/** An earlier TOOL_CALL step of this run, as the runtime stored it. */
const step = (
  args: unknown,
  result: Body,
  toolName = "seerr_request_create",
) => ({
  toolName,
  argsJson: args,
  resultText: JSON.stringify(result),
});

const DONE_RESULT = {
  outcome: "requested",
  mediaType: "movie",
  tmdbId: 438631,
  title: "Dune",
  connection: "Requests",
  posted: true,
};

let steps: unknown[];

beforeEach(() => {
  clearIntegrationState();
  steps = [];
  findSteps.mockReset();
  findSteps.mockImplementation(async () => steps);
  findConnection.mockReset();
  findConnection.mockResolvedValue({
    app: "SEERR",
    agentAccess: "WRITE",
    label: "Requests",
  });
  recordActivity.mockReset();
  vi.mocked(getResolved).mockReset();
  vi.mocked(getResolved).mockResolvedValue(CONNECTION);
  routes = {
    "GET /api/v1/movie/438631": () => json(mediaDoc()),
    "GET /api/v1/tv/90228": () => json(mediaDoc()),
    "POST /api/v1/request": () => json(CREATED, 201),
  };
  fetchMock = vi.fn(async (url: URL, init: { method?: string }) => {
    const handler = routes[`${init.method} ${new URL(String(url)).pathname}`];
    return handler ? handler() : new Response("nope", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("arguments", () => {
  it("rejects {} before any database read or fetch", async () => {
    const { body, result } = await call({});
    expect(body).toEqual({ error: "INVALID_ARGUMENTS", posted: false });
    expect(result.isError).toBe(true);
    expect(findSteps).not.toHaveBeenCalled();
    expect(findConnection).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["tv without seasons", { ...TV, seasons: undefined }],
    ["movie with seasons", { ...MOVIE, seasons: [1] }],
    ["duplicate seasons", { ...TV, seasons: [1, 1] }],
    ["season 0", { ...TV, seasons: [0] }],
    ["empty seasons", { ...TV, seasons: [] }],
    ["unknown connection", { ...MOVIE, connectionId: "other" }],
    ["extra field", { ...MOVIE, is4k: true }],
  ])("rejects %s", async (_label, args) => {
    const { body } = await call(args);
    expect(body).toEqual({ error: "INVALID_ARGUMENTS", posted: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is a WRITE tool bound to apps:write, not read-only, and says so honestly", () => {
    expect(tool.access).toBe("WRITE");
    expect(binding.scope).toBe("apps:write");
    expect(binding.readOnly).toBe(false);
    expect(binding.definition.description).toMatch(
      /admin API key and are approved immediately/,
    );
    expect(binding.definition.description).toMatch(/later failure is possible/);
    expect(binding.definition.description).toMatch(/Check seerr_media_status/);
  });
});

describe("pre-check", () => {
  it.each([
    [5, "already_available"],
    [2, "already_requested"],
    [3, "already_requested"],
    [4, "already_requested"],
    [6, "blocklisted"],
  ])("movie status %i -> %s, no POST", async (status, outcome) => {
    routes["GET /api/v1/movie/438631"] = () => json(mediaDoc(status));
    const { body, result } = await call(MOVIE);
    expect(body).toMatchObject({ outcome, title: "Dune", posted: false });
    expect(result.isError).toBeUndefined();
    expect(posts()).toHaveLength(0);
    expect(recordActivity).not.toHaveBeenCalled();
  });

  it.each([[1], [7], [undefined]])(
    "movie status %s goes on to POST",
    async (status) => {
      routes["GET /api/v1/movie/438631"] = () => json(mediaDoc(status));
      const { body } = await call(MOVIE);
      expect(body.outcome).toBe("requested");
      expect(posts()).toHaveLength(1);
    },
  );

  it("tv AVAILABLE -> already_available, no POST", async () => {
    routes["GET /api/v1/tv/90228"] = () => json(mediaDoc(5));
    const { body } = await call(TV);
    expect(body).toMatchObject({
      outcome: "already_available",
      title: "Dune: Prophecy",
      posted: false,
    });
    expect(posts()).toHaveLength(0);
  });

  it("tv PARTIALLY_AVAILABLE still POSTs", async () => {
    routes["GET /api/v1/tv/90228"] = () => json(mediaDoc(4));
    const { body } = await call(TV);
    expect(body.outcome).toBe("requested");
    expect(posts()).toHaveLength(1);
  });

  it("a 500 from the lookup -> MEDIA_LOOKUP_FAILED, no POST", async () => {
    routes["GET /api/v1/movie/438631"] = () => json({}, 500);
    const { body, result } = await call(MOVIE);
    expect(body).toEqual({
      error: "MEDIA_LOOKUP_FAILED",
      connection: "Requests",
      posted: false,
    });
    expect(result.isError).toBe(true);
    expect(posts()).toHaveLength(0);
  });

  it("a 404 from the lookup -> MEDIA_NOT_FOUND, no POST", async () => {
    routes["GET /api/v1/movie/438631"] = () => json({}, 404);
    const { body } = await call(MOVIE);
    expect(body.error).toBe("MEDIA_NOT_FOUND");
    expect(body.posted).toBe(false);
    expect(posts()).toHaveLength(0);
  });
});

describe("the POST", () => {
  it("201 -> requested; seasons come from the response, the cache is dropped, sessions and latch stay", async () => {
    const { createConnectionClient } =
      await import("@/lib/dashboards/integrations/core/client");
    const client = createConnectionClient(CONNECTION);
    const load = vi.fn().mockResolvedValue(1);
    await client.cached("queue", load);
    client.session.set("SID", 60_000);

    const { body, result, text } = await call(TV);

    expect(body).toEqual({
      outcome: "requested",
      mediaType: "tv",
      tmdbId: 90228,
      title: "Dune: Prophecy",
      connection: "Requests",
      seasons: [1, 3],
      request: { id: 77, status: "APPROVED" },
      posted: true,
    });
    expect(result.isError).toBeUndefined();
    expect(text).not.toContain("[2,1]");

    await client.cached("queue", load);
    expect(load).toHaveBeenCalledTimes(2);
    expect(client.session.get()).toBe("SID");
    expect(() =>
      assertNotLatched(sessionKey(CONNECTION.id, CONNECTION.revision)),
    ).not.toThrow();
  });

  it("sends the key, a minimal sorted body, and none of the forbidden fields", async () => {
    await call(TV);
    await call({ ...MOVIE });
    const [tv, movie] = posts();
    expect(JSON.parse(tv[1].body!)).toEqual({
      mediaType: "tv",
      mediaId: 90228,
      seasons: [1, 2],
    });
    expect(JSON.parse(movie[1].body!)).toEqual({
      mediaType: "movie",
      mediaId: 438631,
    });
    for (const [, init] of posts()) {
      for (const field of [
        "is4k",
        "serverId",
        "profileId",
        "rootFolder",
        "languageProfileId",
        "userId",
        "ignoreQuota",
      ]) {
        expect(init.body).not.toContain(field);
      }
      expect(
        Object.keys((init as { headers: Record<string, string> }).headers),
      ).not.toContain("X-API-User");
    }
    expect(
      (posts()[0][1] as { headers: Record<string, string> }).headers[
        "X-Api-Key"
      ],
    ).toBe("SEERRKEY");
  });

  it('seasons "all" is sent as "all"', async () => {
    await call({ ...TV, seasons: "all" });
    expect(JSON.parse(posts()[0][1].body!).seasons).toBe("all");
  });

  it.each([
    [409, { message: "Request for this media already exists." }],
    [202, { message: "No seasons available to request" }],
  ])("%i -> already_requested, not an error", async (status, doc) => {
    routes["POST /api/v1/request"] = () => json(doc, status);
    const { body, result } = await call(MOVIE);
    expect(body).toMatchObject({ outcome: "already_requested", posted: true });
    expect(result.isError).toBeUndefined();
  });

  it("403 { message } -> refused, latch not set", async () => {
    routes["POST /api/v1/request"] = () =>
      json({ message: "You do not have permission to make 4K requests" }, 403);
    const { body, result } = await call(MOVIE);
    expect(body).toMatchObject({
      outcome: "refused",
      reason: "You do not have permission to make 4K requests",
      posted: true,
    });
    expect(result.isError).toBeUndefined();
    expect(() =>
      assertNotLatched(sessionKey(CONNECTION.id, CONNECTION.revision)),
    ).not.toThrow();
  });

  it("a refusal reason is trimmed to 200 characters and loses paths", async () => {
    routes["POST /api/v1/request"] = () =>
      json({ message: `see /srv/seerr/secret ${"x".repeat(300)}` }, 403);
    const { body } = await call(MOVIE);
    expect((body.reason as string).length).toBeLessThanOrEqual(200);
    expect(body.reason).not.toContain("/srv");
  });

  it.each([
    ["401", () => json({}, 401)],
    [
      "403 { status, error }",
      () => json({ status: 403, error: "You do not have permission" }, 403),
    ],
  ])(
    "%s -> AUTH_FAILED, latch set, nothing counted as posted",
    async (_l, route) => {
      routes["POST /api/v1/request"] = route;
      const { body, result } = await call(MOVIE);
      expect(body).toEqual({
        error: "AUTH_FAILED",
        connection: "Requests",
        posted: false,
      });
      expect(result.isError).toBe(true);
      expect(() =>
        assertNotLatched(sessionKey(CONNECTION.id, CONNECTION.revision)),
      ).toThrow();
      expect(recordActivity).not.toHaveBeenCalled();
    },
  );

  it("a 500 after the POST -> UPSTREAM_UNCERTAIN with posted: true, and an Activity row", async () => {
    routes["POST /api/v1/request"] = () => json({}, 500);
    const { body, result } = await call(MOVIE);
    expect(body).toEqual({
      error: "UPSTREAM_UNCERTAIN",
      connection: "Requests",
      posted: true,
    });
    expect(result.isError).toBe(true);
    expect(recordActivity).toHaveBeenCalledTimes(1);
  });

  it("an unreadable 201 body is uncertain too", async () => {
    routes["POST /api/v1/request"] = () => new Response("ok", { status: 201 });
    const { body } = await call(MOVIE);
    expect(body).toMatchObject({ error: "UPSTREAM_UNCERTAIN", posted: true });
  });

  it("a network error after dispatch is uncertain", async () => {
    routes["POST /api/v1/request"] = () => {
      throw new TypeError("fetch failed");
    };
    const { body } = await call(MOVIE);
    expect(body).toMatchObject({ error: "UPSTREAM_UNCERTAIN", posted: true });
  });

  it("records one Activity row for a posted request, without secrets or URLs", async () => {
    await call(MOVIE);
    expect(recordActivity).toHaveBeenCalledTimes(1);
    expect(recordActivity).toHaveBeenCalledWith("ws-1", {
      operatorId: "agent:run-1",
      operatorName: "Media agent",
      action: "request",
      entityType: "app_connection",
      entityId: "c-seerr",
      entityLabel: "Requests",
      details: 'Seerr movie 438631 "Dune": requested',
    });
  });

  it("bounds the echoed title and seasons so the stored result is never truncated", async () => {
    routes["GET /api/v1/tv/90228"] = () =>
      json({ ...mediaDoc(), name: "T".repeat(500) });
    routes["POST /api/v1/request"] = () =>
      json(
        {
          id: 1,
          status: 2,
          seasons: Array.from({ length: 150 }, (_, i) => ({
            seasonNumber: i + 1,
          })),
        },
        201,
      );
    const { body, text } = await call(TV);
    expect((body.title as string).length).toBe(200);
    expect((body.seasons as number[]).length).toBe(100);
    expect(text.length).toBeLessThan(1000);
  });

  it("output never contains what the upstream document carried", async () => {
    const { text } = await call(TV);
    for (const needle of [
      "email",
      "plexToken",
      "apiKey",
      LEAK.email,
      LEAK.plexToken,
      LEAK.apiKey,
      "plex.lan",
      "seerr.lan",
      "ratingKey",
      "SEERRKEY",
    ]) {
      expect(text).not.toContain(needle);
    }
    const details = JSON.stringify(recordActivity.mock.calls);
    expect(details).not.toContain("seerr.lan");
    expect(details).not.toContain("SEERRKEY");
  });
});

describe("journal", () => {
  it("the same args, in another key and season order, are answered from the earlier attempt", async () => {
    steps = [
      step(
        {
          seasons: [1, 2],
          tmdbId: 90228,
          mediaType: "tv",
          connectionId: "c-seerr",
        },
        { ...DONE_RESULT, mediaType: "tv", tmdbId: 90228 },
      ),
    ];
    const { body, result } = await call(TV);
    expect(body).toMatchObject({
      outcome: "already_done_in_earlier_attempt",
      previous: { outcome: "requested", posted: true },
      posted: false,
    });
    expect(result.isError).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(recordActivity).not.toHaveBeenCalled();
  });

  it("an earlier uncertain result -> uncertain_earlier_attempt, no fetch", async () => {
    steps = [
      step(MOVIE, {
        error: "UPSTREAM_UNCERTAIN",
        connection: "Requests",
        posted: true,
      }),
    ];
    const { body, result } = await call(MOVIE);
    expect(body).toMatchObject({
      outcome: "uncertain_earlier_attempt",
      previous: { error: "UPSTREAM_UNCERTAIN" },
      posted: false,
    });
    expect(result.isError).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("different args are a miss and proceed", async () => {
    steps = [step({ ...MOVIE, tmdbId: 1 }, { ...DONE_RESULT, tmdbId: 1 })];
    const { body } = await call(MOVIE);
    expect(body.outcome).toBe("requested");
    expect(posts()).toHaveLength(1);
  });

  it("an earlier step that never posted is a miss", async () => {
    steps = [step(MOVIE, { error: "AUTH_FAILED", posted: false })];
    const { body } = await call(MOVIE);
    expect(body.outcome).toBe("requested");
  });

  it("an earlier apps:write step with an unreadable result is uncertain, no fetch", async () => {
    steps = [
      {
        toolName: "seerr_request_create",
        toolScope: "apps:write",
        argsJson: MOVIE,
        resultText:
          '{"outcome":"requested","title":"Du\n[truncated 90 characters]',
      },
    ];
    const { body } = await call(MOVIE);
    expect(body).toMatchObject({
      outcome: "uncertain_earlier_attempt",
      previous: { error: "UNREADABLE_RESULT", posted: true },
      posted: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("an unreadable step with other arguments is not a repeat, it only counts toward the cap", async () => {
    steps = [
      {
        toolName: "seerr_request_create",
        toolScope: "apps:write",
        argsJson: { connectionId: "c-seerr", mediaType: "movie", tmdbId: 1 },
        resultText: '{"outcome":"requested","pos',
      },
    ];
    const { body } = await call(MOVIE);
    expect(body.outcome).toBe("requested");
  });

  it("is scoped to this run, workspace and tool in the query", async () => {
    await call(MOVIE);
    expect(findSteps).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: "ws-1",
          runId: "run-1",
          kind: "TOOL_CALL",
          toolScope: "apps:write",
        },
      }),
    );
  });
});

describe("cap", () => {
  const posted = (tmdbId: number) =>
    step({ ...MOVIE, tmdbId }, { ...DONE_RESULT, tmdbId });

  it(`${APP_WRITE_CALLS_PER_RUN} earlier posted steps -> WRITE_LIMIT_REACHED, no fetch`, async () => {
    steps = [1, 2, 3, 4, 5].map(posted);
    const { body, result } = await call(MOVIE);
    expect(body).toEqual({ error: "WRITE_LIMIT_REACHED", posted: false });
    expect(result.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("five unreadable apps:write steps count toward the cap, no fetch", async () => {
    steps = [1, 2, 3, 4, 5].map((n) => ({
      toolName: "seerr_request_create",
      toolScope: "apps:write",
      argsJson: { ...MOVIE, tmdbId: n },
      resultText: "{truncated",
    }));
    const { body } = await call(MOVIE);
    expect(body).toEqual({ error: "WRITE_LIMIT_REACHED", posted: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("unreadable steps with unparseable args still count toward the cap", async () => {
    steps = [1, 2, 3, 4, 5].map(() => ({
      toolName: "seerr_request_create",
      toolScope: "apps:write",
      argsJson: { garbage: true },
      resultText: "{truncated",
    }));
    const { body } = await call(MOVIE);
    expect(body.error).toBe("WRITE_LIMIT_REACHED");
  });

  it("a repeat of one of five posted calls is answered from the journal, not the cap", async () => {
    steps = [1, 2, 3, 4, 438631].map(posted);
    const { body, result } = await call(MOVIE);
    expect(body).toMatchObject({
      outcome: "already_done_in_earlier_attempt",
      posted: false,
    });
    expect(result.isError).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("four posted steps leave one request", async () => {
    steps = [1, 2, 3, 4].map(posted);
    const { body } = await call(MOVIE);
    expect(body.outcome).toBe("requested");
  });

  it("five earlier steps that did not post do not count", async () => {
    steps = [1, 2, 3, 4, 5].map((n) =>
      step({ ...MOVIE, tmdbId: n }, { error: "AUTH_FAILED", posted: false }),
    );
    const { body } = await call(MOVIE);
    expect(body.outcome).toBe("requested");
  });

  it("queries every write step of the run (toolScope apps:write)", async () => {
    await call(MOVIE);
    const where = findSteps.mock.calls[0][0].where;
    expect(where.toolScope).toBe("apps:write");
  });
});

describe("live access", () => {
  it("lowered to READ since the run started -> ACCESS_REVOKED, no fetch", async () => {
    findConnection.mockResolvedValue({
      app: "SEERR",
      agentAccess: "READ",
      label: "Requests",
    });
    const { body, result } = await call(MOVIE);
    expect(body).toEqual({ error: "ACCESS_REVOKED", posted: false });
    expect(result.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a deleted connection -> CONNECTION_NOT_FOUND", async () => {
    findConnection.mockResolvedValue(null);
    const { body } = await call(MOVIE);
    expect(body).toEqual({ error: "CONNECTION_NOT_FOUND", posted: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("queries by workspace as well as id", async () => {
    await call(MOVIE);
    expect(findConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "c-seerr", workspaceId: "ws-1" },
      }),
    );
  });

  it("CREDENTIALS_UNAVAILABLE before dispatch -> code and label, posted: false", async () => {
    const { IntegrationError } =
      await import("@/lib/dashboards/integrations/core/errors");
    vi.mocked(getResolved).mockRejectedValue(
      new IntegrationError("CREDENTIALS_UNAVAILABLE"),
    );
    const { body } = await call(MOVIE);
    expect(body).toEqual({
      error: "CREDENTIALS_UNAVAILABLE",
      connection: "Requests",
      posted: false,
    });
  });
});
