import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

process.env.CREDENTIAL_ENCRYPTION_KEY ??=
  "7d65bff94a983c4052b8fce4bbc9ed8a50c4c014fca6c22121a2662d9e9a2bea";

vi.mock("node:dns", () => ({ lookup: vi.fn() }));

import { db } from "@/lib/db";
import { resolveIntegrationToolset } from "@/lib/agents/integrations/resolve";
import {
  toolResultToText,
  type AgentToolBinding,
  type AgentToolContext,
} from "@/lib/agents/tools";
import { clearIntegrationState } from "@/lib/dashboards/integrations/core/client";
import * as agentsService from "@/lib/services/agents";
import * as appConnections from "@/lib/services/app-connections";
import * as runsService from "@/lib/services/agent-runs";

// A write that survives a retried run: the real resolver binds the tool, the
// real database holds the steps, only the network is stubbed. The tool's step is
// written exactly as the runtime writes it (runtime.ts, runToolCall).

const MOVIE_ARGS = (connectionId: string) => ({
  connectionId,
  mediaType: "movie",
  tmdbId: 438631,
});

let workspaceId: string;
let fetchMock: ReturnType<typeof vi.fn>;

beforeAll(async () => {
  const workspace = await db.workspace.create({
    data: {
      name: "Agent app actions test workspace",
      slug: `agent-app-actions-${randomUUID()}`,
      updatedAt: new Date(),
    },
  });
  workspaceId = workspace.id;
});

afterAll(async () => {
  if (workspaceId) {
    await db.workspace.delete({ where: { id: workspaceId } }).catch(() => {});
  }
});

beforeEach(async () => {
  clearIntegrationState();
  await db.agentRun.deleteMany({ where: { workspaceId } });
  await db.agent.deleteMany({ where: { workspaceId } });
  await db.appConnection.deleteMany({ where: { workspaceId } });
  await db.activity.deleteMany({ where: { workspaceId } });

  fetchMock = vi.fn(async (url: URL, init: { method?: string }) => {
    const path = new URL(String(url)).pathname;
    const reply = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    if (init.method === "GET" && path === "/api/v1/movie/438631") {
      return reply({ id: 438631, title: "Dune", releaseDate: "2021-09-15" });
    }
    if (init.method === "POST" && path === "/api/v1/request") {
      return reply({ id: 9, status: 2, type: "movie" }, 201);
    }
    return new Response("nope", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function setup() {
  const connection = await appConnections.create(workspaceId, {
    app: "SEERR",
    label: "Requests",
    baseUrl: "http://seerr.lan:5055",
    apiKey: `key-${randomUUID()}`,
    allowInsecureTls: false,
    agentAccess: "WRITE",
  });
  const agent = await agentsService.createAgent(workspaceId, {
    name: `Requester ${randomUUID()}`,
    instructions: "Request what the operator asks for.",
    scopes: ["apps:write"],
    appConnectionIds: [connection.id],
  });
  const run = await runsService.createManualRun(workspaceId, agent.id, null);
  return { connectionId: connection.id, agentName: agent.name, runId: run!.id };
}

/** Claims the run and binds its tools, like the runtime does at the start. */
async function start(runId: string, agentName: string, later?: Date) {
  const claimed = await runsService.claimDueAgentRuns(
    5,
    later ? { now: () => later, leaseToken: () => randomUUID() } : undefined,
  );
  const claim = claimed.find((c) => c.id === runId)!;
  expect(claim).toBeDefined();
  const state = await runsService.loadRunState(claim);
  const tools = await resolveIntegrationToolset(
    workspaceId,
    state.integrations,
  );
  const tool = tools.find((t) => t.name === "seerr_request_create")!;
  expect(tool).toBeDefined();
  const ctx: AgentToolContext = {
    workspaceId,
    scopes: state.scopes,
    tokenId: `agent:${claim.id}`,
    tokenName: agentName,
    runId: claim.id,
    agentId: state.agentId,
    leaseToken: claim.leaseToken,
  };
  return { claim, tool, ctx };
}

/** invoke + appendStep exactly as runtime.ts does after a tool call. */
async function callAndRecord(
  claim: runsService.ClaimedAgentRun,
  tool: AgentToolBinding,
  ctx: AgentToolContext,
  index: number,
  args: unknown,
) {
  const result = await tool.invoke(args, ctx);
  const { text, isError } = toolResultToText(result);
  await runsService.appendStep(claim, {
    index,
    kind: "TOOL_CALL",
    toolName: tool.name,
    toolScope: tool.scope,
    argsJson: (args ?? {}) as never,
    resultText: text,
    isError,
    durationMs: 1,
  });
  return JSON.parse(text) as Record<string, unknown>;
}

const posts = () =>
  (fetchMock.mock.calls as [URL, { method?: string }][]).filter(
    ([, init]) => init.method === "POST",
  );

describe("seerr_request_create across a retried run", () => {
  it("requests once, then answers the retry from the journal", async () => {
    const { connectionId, agentName, runId } = await setup();

    const first = await start(runId, agentName);
    const body = await callAndRecord(
      first.claim,
      first.tool,
      first.ctx,
      0,
      MOVIE_ARGS(connectionId),
    );
    expect(body).toMatchObject({
      outcome: "requested",
      title: "Dune",
      connection: "Requests",
      posted: true,
    });

    await runsService.failRun(first.claim, {
      message: "rate limited",
      retryable: true,
    });
    const later = new Date(Date.now() + 10 * 60 * 1000);
    const second = await start(runId, agentName, later);
    expect(second.claim.leaseToken).not.toBe(first.claim.leaseToken);

    // Same args, other key order: still the same write.
    const retried = await callAndRecord(
      second.claim,
      second.tool,
      second.ctx,
      1,
      { tmdbId: 438631, mediaType: "movie", connectionId },
    );
    expect(retried).toMatchObject({
      outcome: "already_done_in_earlier_attempt",
      previous: { outcome: "requested", posted: true },
      posted: false,
    });

    expect(posts()).toHaveLength(1);

    const rows = await db.activity.findMany({ where: { workspaceId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      operatorId: `agent:${runId}`,
      operatorName: agentName,
      action: "request",
      entityType: "app_connection",
      entityId: connectionId,
      entityLabel: "Requests",
      details: 'Seerr movie 438631 "Dune": requested',
    });
  });

  it("refuses once the connection's assistant access is lowered mid-run", async () => {
    const { connectionId, agentName, runId } = await setup();
    const { tool, ctx } = await start(runId, agentName);

    await db.appConnection.update({
      where: { id: connectionId },
      data: { agentAccess: "READ" },
    });

    const result = await tool.invoke(MOVIE_ARGS(connectionId), ctx);
    expect(JSON.parse(toolResultToText(result).text)).toEqual({
      error: "ACCESS_REVOKED",
      posted: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await db.activity.count({ where: { workspaceId } })).toBe(0);
  });

  it("a SCHEDULE run never gets the write tool", async () => {
    const { connectionId } = await setup();
    const agent = await db.agent.findFirstOrThrow({ where: { workspaceId } });
    const scheduled = await runsService.createRun(workspaceId, {
      agentId: agent.id,
      trigger: "SCHEDULE",
      idempotencyKey: `schedule:${randomUUID()}`,
    });
    const [claim] = (await runsService.claimDueAgentRuns(5)).filter(
      (c) => c.id === scheduled!.id,
    );
    const state = await runsService.loadRunState(claim);
    const tools = await resolveIntegrationToolset(
      workspaceId,
      state.integrations,
    );
    expect(tools.map((t) => t.name)).not.toContain("seerr_request_create");
    expect(connectionId).toBeTruthy();
  });
});
