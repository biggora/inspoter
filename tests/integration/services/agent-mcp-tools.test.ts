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
import { parseIntegrationSnapshot } from "@/lib/agents/integrations/access";
import { resolveMcpToolset } from "@/lib/agents/integrations/mcp/resolve";
import { resolveIntegrationToolset } from "@/lib/agents/integrations/resolve";
import {
  toolResultToText,
  type AgentToolBinding,
  type AgentToolContext,
} from "@/lib/agents/tools";
import * as agentsService from "@/lib/services/agents";
import * as appConnections from "@/lib/services/app-connections";
import * as mcpServers from "@/lib/services/mcp-servers";
import * as runsService from "@/lib/services/agent-runs";
import { startFake, TOKEN, type Fake } from "../../helpers/mcp-stub-server";

// External MCP tools through a whole run's seams: the snapshot written by
// createRun, the resolver of the start, the bindings and the journal in the
// real database, against the loopback stub (never a real server).

let workspaceId: string;
let fake: Fake;
let serverId: string;

beforeAll(async () => {
  const workspace = await db.workspace.create({
    data: {
      name: "Agent mcp tools test workspace",
      slug: `agent-mcp-tools-${randomUUID()}`,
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
  fake = await startFake();
  await db.agentRun.deleteMany({ where: { workspaceId } });
  await db.agent.deleteMany({ where: { workspaceId } });
  await db.mcpServerConnection.deleteMany({ where: { workspaceId } });
  await db.appConnection.deleteMany({ where: { workspaceId } });
  await db.activity.deleteMany({ where: { workspaceId } });
});

afterEach(async () => {
  await fake.close();
});

type Access = "READ" | "WRITE";

/** A registered server whose allowlist is `enable` (name -> class). */
async function register(
  enable: Record<string, Access>,
  agentAccess: "NONE" | Access = "WRITE",
) {
  const created = await mcpServers.create(workspaceId, {
    label: "Stub",
    prefix: "stub",
    url: fake.url,
    token: TOKEN,
    allowInsecureTls: false,
    agentAccess,
  } as Parameters<typeof mcpServers.create>[1]);
  const refreshed = await mcpServers.refresh(workspaceId, created.id);
  if (!refreshed.ok) throw new Error(`refresh failed: ${refreshed.code}`);
  await enableTools(created.id, enable);
  serverId = created.id;
  return created.id;
}

async function enableTools(id: string, enable: Record<string, Access>) {
  const detail = await mcpServers.get(workspaceId, id);
  await mcpServers.setEnabledTools(
    workspaceId,
    id,
    Object.entries(enable).map(([name, access]) => ({
      name,
      access,
      schemaHash: detail.tools.find((t) => t.name === name)!.schemaHash,
    })),
  );
}

async function agentRun(
  scopes: ("apps:read" | "apps:write")[],
  trigger: "MANUAL" | "SCHEDULE" = "MANUAL",
  mcpServerIds: string[] = [serverId],
) {
  const agent = await agentsService.createAgent(workspaceId, {
    name: `Agent ${randomUUID()}`,
    instructions: "Use the external tools.",
    scopes,
    mcpServerIds,
  });
  const run = await runsService.createRun(workspaceId, {
    agentId: agent.id,
    trigger,
    idempotencyKey: randomUUID(),
  });
  return { agent, runId: run!.id };
}

async function snapshotOf(runId: string) {
  const row = await db.agentRun.findFirstOrThrow({
    where: { id: runId, workspaceId },
    select: { snapshotIntegrations: true },
  });
  return parseIntegrationSnapshot(row.snapshotIntegrations);
}

const names = (bindings: AgentToolBinding[]) => bindings.map((b) => b.name);

describe("snapshot gates", () => {
  it("stores the tools whose class the access covers (WRITE agent and server)", async () => {
    await register({ echo: "READ", slow: "WRITE" });
    const { runId } = await agentRun(["apps:write"]);
    const snapshot = await snapshotOf(runId);
    expect(snapshot.mcp).toHaveLength(1);
    expect(snapshot.mcp![0]).toMatchObject({
      serverId,
      label: "Stub",
      prefix: "stub",
      access: "WRITE",
    });
    expect(
      snapshot.mcp![0].tools.map((t) => [t.exposedName, t.access]),
    ).toEqual([
      ["stub__echo", "READ"],
      ["stub__slow", "WRITE"],
    ]);
    expect(snapshot.mcp![0].tools[0].schemaHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("a READ scope leaves the write tool out, never downgraded", async () => {
    await register({ echo: "READ", slow: "WRITE" });
    const { runId } = await agentRun(["apps:read"]);
    const server = (await snapshotOf(runId)).mcp![0];
    expect(server.access).toBe("READ");
    expect(server.tools.map((t) => [t.name, t.access])).toEqual([
      ["echo", "READ"],
    ]);
  });

  it("a READ server grant caps a WRITE scope", async () => {
    await register({ echo: "READ", slow: "WRITE" }, "READ");
    const { runId } = await agentRun(["apps:write"]);
    const server = (await snapshotOf(runId)).mcp![0];
    expect(server.access).toBe("READ");
    expect(server.tools.map((t) => t.name)).toEqual(["echo"]);
  });

  it("a scheduled run gets no write tool", async () => {
    await register({ echo: "READ", slow: "WRITE" });
    const { runId } = await agentRun(["apps:write"], "SCHEDULE");
    const server = (await snapshotOf(runId)).mcp![0];
    expect(server.access).toBe("READ");
    expect(server.tools.map((t) => t.name)).toEqual(["echo"]);
  });

  it("no apps scope, no server grant, or no mcpServerIds: no servers", async () => {
    await register({ echo: "READ" });
    expect((await snapshotOf((await agentRun([])).runId)).mcp).toBeUndefined();

    expect(
      (await snapshotOf((await agentRun(["apps:read"], "MANUAL", [])).runId))
        .mcp,
    ).toBeUndefined();

    await mcpServers.update(workspaceId, serverId, { agentAccess: "NONE" });
    expect(
      (await snapshotOf((await agentRun(["apps:read"])).runId)).mcp,
    ).toBeUndefined();
  });

  it("is exposed to the run detail as `mcp`", async () => {
    await register({ echo: "READ", slow: "WRITE" });
    const { runId } = await agentRun(["apps:write"]);
    const detail = await runsService.getRunDetail(workspaceId, runId);
    expect(detail.mcp).toEqual([
      {
        serverId,
        label: "Stub",
        access: "WRITE",
        tools: [
          { exposedName: "stub__echo", access: "READ" },
          { exposedName: "stub__slow", access: "WRITE" },
        ],
      },
    ]);
    expect(detail.integrations).toEqual([]);
  });
});

describe("legacy snapshots", () => {
  it("a {apps} row still resolves its app tools and no MCP tools", async () => {
    const connection = await appConnections.create(workspaceId, {
      app: "SEERR",
      label: "Requests",
      baseUrl: "http://seerr.lan:5055",
      apiKey: `key-${randomUUID()}`,
      allowInsecureTls: false,
      agentAccess: "READ",
    });
    const legacy = {
      apps: [
        {
          id: connection.id,
          app: "SEERR",
          label: "Requests",
          access: "READ",
        },
      ],
    };
    const snapshot = parseIntegrationSnapshot(legacy);
    expect(snapshot.mcp).toBeUndefined();
    expect(
      (await resolveIntegrationToolset(workspaceId, snapshot)).length,
    ).toBeGreaterThan(0);
    const mcp = await resolveMcpToolset(workspaceId, snapshot);
    expect(mcp.bindings).toEqual([]);
    expect(fake.seen).toHaveLength(0);
  });
});

describe("resolving at the start", () => {
  it("binds the snapshot's tools", async () => {
    await register({ echo: "READ", slow: "WRITE" });
    const { runId } = await agentRun(["apps:write"]);
    const mcp = await resolveMcpToolset(workspaceId, await snapshotOf(runId));
    expect(names(mcp.bindings)).toEqual(["stub__echo", "stub__slow"]);
    expect(mcp.bindings.map((b) => b.scope)).toEqual([
      "apps:read",
      "apps:write",
    ]);
    await mcp.dispose();
  });

  it("drops a tool the server changed after the run was created", async () => {
    await register({ echo: "READ", slow: "WRITE" });
    const { runId } = await agentRun(["apps:write"]);
    fake.tools.p1[0].description = "Now it does something else";
    const refreshed = await mcpServers.refresh(workspaceId, serverId);
    expect(refreshed.ok).toBe(true);
    const mcp = await resolveMcpToolset(workspaceId, await snapshotOf(runId));
    expect(names(mcp.bindings)).toEqual(["stub__slow"]);
    await mcp.dispose();
  });

  it("drops a tool the operator switched off, and widens nothing", async () => {
    await register({ echo: "READ", slow: "WRITE" });
    const { runId } = await agentRun(["apps:write"]);
    await enableTools(serverId, { echo: "READ", slow: "WRITE" });
    await enableTools(serverId, { slow: "WRITE" });
    const mcp = await resolveMcpToolset(workspaceId, await snapshotOf(runId));
    expect(names(mcp.bindings)).toEqual(["stub__slow"]);
    await mcp.dispose();

    // A READ tool turned into a WRITE one is not what the run was created with.
    await enableTools(serverId, { echo: "WRITE", slow: "WRITE" });
    const again = await resolveMcpToolset(workspaceId, await snapshotOf(runId));
    expect(names(again.bindings)).toEqual(["stub__slow"]);
    await again.dispose();
  });

  it("a lowered server grant drops the write tools; a raised one adds none", async () => {
    await register({ echo: "READ", slow: "WRITE" });
    const { runId } = await agentRun(["apps:write"]);
    await mcpServers.update(workspaceId, serverId, { agentAccess: "READ" });
    const lowered = await resolveMcpToolset(
      workspaceId,
      await snapshotOf(runId),
    );
    expect(names(lowered.bindings)).toEqual(["stub__echo"]);
    await lowered.dispose();

    await mcpServers.update(workspaceId, serverId, { agentAccess: "NONE" });
    const none = await resolveMcpToolset(workspaceId, await snapshotOf(runId));
    expect(none.bindings).toEqual([]);

    // Created as READ, the server raised afterwards: still READ.
    await mcpServers.update(workspaceId, serverId, { agentAccess: "READ" });
    const reading = await agentRun(["apps:write"]);
    await mcpServers.update(workspaceId, serverId, { agentAccess: "WRITE" });
    const raised = await resolveMcpToolset(
      workspaceId,
      await snapshotOf(reading.runId),
    );
    expect(names(raised.bindings)).toEqual(["stub__echo"]);
    await raised.dispose();
  });

  it("a deleted server loses all its tools", async () => {
    await register({ echo: "READ" });
    const { runId } = await agentRun(["apps:read"]);
    await mcpServers.remove(workspaceId, serverId);
    const mcp = await resolveMcpToolset(workspaceId, await snapshotOf(runId));
    expect(mcp.bindings).toEqual([]);
  });

  it("offers at most 64 tools, in snapshot order", async () => {
    fake.tools.p1 = Array.from({ length: 70 }, (_, n) => ({
      name: `t${String(n).padStart(2, "0")}`,
      inputSchema: { type: "object" },
    }));
    fake.tools.p2 = [];
    await register(
      Object.fromEntries(fake.tools.p1.map((t) => [t.name, "READ" as Access])),
    );
    const { runId } = await agentRun(["apps:read"]);
    const mcp = await resolveMcpToolset(workspaceId, await snapshotOf(runId));
    expect(mcp.bindings).toHaveLength(64);
    expect(mcp.bindings[0].name).toBe("stub__t00");
    expect(mcp.bindings[63].name).toBe("stub__t63");
    await mcp.dispose();
  });
});

describe("a run's calls", () => {
  /** Claims the run, binds the tools and records steps as the runtime does. */
  async function start(runId: string, timeoutMs?: number) {
    const claimed = await runsService.claimDueAgentRuns(5);
    const claim = claimed.find((c) => c.id === runId)!;
    expect(claim).toBeDefined();
    const state = await runsService.loadRunState(claim);
    const mcp = await resolveMcpToolset(workspaceId, state.integrations, {
      timeoutMs,
    });
    const tools = new Map(mcp.bindings.map((b) => [b.name, b]));
    const ctx: AgentToolContext = {
      workspaceId,
      scopes: state.scopes,
      tokenId: `agent:${claim.id}`,
      tokenName: "Agent",
      runId: claim.id,
      agentId: state.agentId,
      leaseToken: claim.leaseToken,
    };
    let index = 0;
    async function callRaw(name: string, args: unknown): Promise<string> {
      const tool = tools.get(name)!;
      const { text, isError } = toolResultToText(await tool.invoke(args, ctx));
      await runsService.appendStep(claim, {
        index: index++,
        kind: "TOOL_CALL",
        toolName: tool.name,
        toolScope: tool.scope,
        argsJson: (args ?? {}) as never,
        resultText: text,
        isError,
        durationMs: 1,
      });
      return text;
    }
    async function call(name: string, args: unknown) {
      const tool = tools.get(name)!;
      const result = await tool.invoke(args, ctx);
      const { text, isError } = toolResultToText(result);
      await runsService.appendStep(claim, {
        index: index++,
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
    return { mcp, call, callRaw };
  }

  it("a timed-out write is never sent twice, and writes one Activity row", async () => {
    await register({ slow: "WRITE" });
    const { runId } = await agentRun(["apps:write"]);
    const { mcp, call } = await start(runId, 300);

    const first = await call("stub__slow", { id: 1 });
    expect(first).toEqual({
      outcome: "uncertain",
      posted: true,
      server: "Stub",
      error: "MCP_TIMEOUT",
    });
    const second = await call("stub__slow", { id: 1 });
    expect(second).toMatchObject({
      outcome: "uncertain_earlier_attempt",
      posted: false,
    });
    expect(fake.count("tools/call")).toBe(1);

    const rows = await db.activity.findMany({ where: { workspaceId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "tool_call",
      entityType: "mcp_server",
      entityId: serverId,
      operatorId: expect.stringMatching(/^agent:/),
    });
    expect(rows[0].details).toBe("Called slow");
    await mcp.dispose();
  });

  it("a successful write is journaled; a server error does not block a retry", async () => {
    await register({ echo: "WRITE" });
    const { runId } = await agentRun(["apps:write"]);
    const { mcp, call } = await start(runId);

    expect(await call("stub__echo", { text: "hi" })).toEqual({
      outcome: "done",
      posted: true,
      server: "Stub",
      result: "echo: hi",
    });
    expect(await call("stub__echo", { text: "hi" })).toMatchObject({
      outcome: "already_done_in_earlier_attempt",
    });
    expect(fake.count("tools/call")).toBe(1);

    const failing = { text: "bad", fail: true };
    expect(await call("stub__echo", failing)).toMatchObject({
      outcome: "failed",
      posted: true,
      isError: true,
    });
    expect(await call("stub__echo", failing)).toMatchObject({
      outcome: "failed",
    });
    expect(fake.count("tools/call")).toBe(3);
    expect(await db.activity.count({ where: { workspaceId } })).toBe(3);
    await mcp.dispose();
  });

  it("a grant lowered after the start stops a write before it is sent", async () => {
    await register({ echo: "WRITE" });
    const { runId } = await agentRun(["apps:write"]);
    const { mcp, call } = await start(runId);
    await mcpServers.update(workspaceId, serverId, { agentAccess: "READ" });
    expect(await call("stub__echo", { text: "hi" })).toMatchObject({
      posted: false,
      error: "ACCESS_REVOKED",
    });
    expect(fake.count("tools/call")).toBe(0);
    expect(await db.activity.count({ where: { workspaceId } })).toBe(0);
    await mcp.dispose();
  });

  it("a NUL in a server's read result is stored, and the run goes on", async () => {
    await register({ echo: "READ" });
    const { runId } = await agentRun(["apps:read"]);
    const { mcp, callRaw } = await start(runId);
    // The stub echoes the text back, so the server's answer holds a NUL.
    const body = await callRaw("stub__echo", { text: "a\u0000b" });
    expect(body).toBe("echo: a\ufffdb");
    const stored = await db.agentRunStep.findFirstOrThrow({
      where: { runId, workspaceId },
    });
    expect(stored.resultText).toBe("echo: a\ufffdb");
    expect(stored.isError).toBe(false);
    await mcp.dispose();
  });

  it("the step write itself scrubs text a row cannot hold", async () => {
    await register({ echo: "READ" });
    const { runId } = await agentRun(["apps:read"]);
    const claim = (await runsService.claimDueAgentRuns(5)).find(
      (c) => c.id === runId,
    )!;
    await runsService.appendStep(claim, {
      index: 0,
      kind: "TOOL_CALL",
      toolName: "t\u0000",
      resultText: "r\u0000 \ud800",
      argsJson: { "k\u0000": ["v\u0000"] },
      durationMs: 1,
    });
    const stored = await db.agentRunStep.findFirstOrThrow({
      where: { runId, workspaceId },
    });
    expect(stored.toolName).toBe("t\ufffd");
    expect(stored.resultText).toBe("r\ufffd \ufffd");
    expect(stored.argsJson).toEqual({ "k\ufffd": ["v\ufffd"] });
  });

  it("dispose closes the connections: the next call connects again", async () => {
    await register({ echo: "READ" });
    const { runId } = await agentRun(["apps:read"]);
    const { mcp } = await start(runId);
    const read = mcp.bindings[0];
    const args = { text: "a" };
    const before = fake.count("initialize"); // the refresh in register()
    expect(toolResultToText(await read.invoke(args, {} as never)).text).toBe(
      "echo: a",
    );
    await read.invoke(args, {} as never);
    expect(fake.count("initialize")).toBe(before + 1);
    await mcp.dispose();
    await read.invoke(args, {} as never);
    expect(fake.count("initialize")).toBe(before + 2);
    await mcp.dispose();
  });
});
