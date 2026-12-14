import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

process.env.CREDENTIAL_ENCRYPTION_KEY ??=
  "7d65bff94a983c4052b8fce4bbc9ed8a50c4c014fca6c22121a2662d9e9a2bea";

// Partial mocks that keep the real behaviour and record calls: the read path
// must never decrypt a credential nor reach a server or an app (AC-AGT-016,
// AC-AGT-018, plan 5.e).
vi.mock("@/lib/crypto/credentials", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/crypto/credentials")>();
  return { ...actual, decrypt: vi.fn(actual.decrypt) };
});
vi.mock("@/lib/net/mcp-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/net/mcp-client")>();
  return { ...actual, openMcpClient: vi.fn(actual.openMcpClient) };
});
vi.mock("@/lib/dashboards/integrations/core/client", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/lib/dashboards/integrations/core/client")
    >();
  return {
    ...actual,
    createConnectionClient: vi.fn(actual.createConnectionClient),
  };
});

import { db } from "@/lib/db";
import { decrypt } from "@/lib/crypto/credentials";
import { openMcpClient } from "@/lib/net/mcp-client";
import { createConnectionClient } from "@/lib/dashboards/integrations/core/client";
import * as webhookTokensService from "@/lib/services/webhookTokens";
import * as agentsService from "@/lib/services/agents";
import * as mcpServersService from "@/lib/services/mcp-servers";
import * as appConnectionsService from "@/lib/services/app-connections";
import { GET as listAgents } from "@/app/api/v1/agents/route";
import {
  GET as getAgent,
  PATCH as patchAgent,
} from "@/app/api/v1/agents/[agentId]/route";
import { POST as createAgentRoute } from "@/app/api/v1/agents/route";
import { TOKEN_ONLY_TOOLS } from "@/lib/mcp/tools/agent-config";
import * as schedulesService from "@/lib/services/agent-schedules";
import { GET as listMcpServers } from "@/app/api/v1/mcp-servers/route";
import { GET as getMcpServer } from "@/app/api/v1/mcp-servers/[serverId]/route";
import { GET as listAppConnections } from "@/app/api/v1/app-connections/route";
import * as agentsRoute from "@/app/api/v1/agents/route";
import * as agentRoute from "@/app/api/v1/agents/[agentId]/route";
import * as serversRoute from "@/app/api/v1/mcp-servers/route";
import * as serverRoute from "@/app/api/v1/mcp-servers/[serverId]/route";
import * as connectionsRoute from "@/app/api/v1/app-connections/route";

// /api/v1/{agents,mcp-servers,app-connections} end-to-end (slice C1, read
// only): the bearer token is the sole authority, agents:read is a token-only
// scope, and nothing secret, addressable or outbound is reachable.

const PREFIX = `v1-agent-config-${randomUUID()}`;
const SECRET_TOKEN = `mcp-secret-${randomUUID()}`;
const API_KEY = `api-key-${randomUUID()}`;
const USERNAME = `login-${randomUUID()}`;
const MCP_URL = "https://mcp-private.lan.invalid/path?key=zzz";
const APP_URL = "http://radarr-private.lan.invalid:7878";

let workspaceId: string;
let otherWorkspaceId: string;
let readToken: string;
let mcpOnlyToken: string;
let scopelessToken: string;
let revokedToken: string;
let otherWorkspaceToken: string;
let agentId: string;
let otherAgentId: string;
let serverId: string;
let otherServerId: string;

function request(path: string, token: string | null): NextRequest {
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return new NextRequest(`http://localhost${path}`, { headers });
}

function params<T extends Record<string, string>>(value: T) {
  return { params: Promise.resolve(value) };
}

async function seedServer(ws: string, label: string, prefix: string) {
  const created = await mcpServersService.create(ws, {
    label,
    prefix,
    url: MCP_URL,
    token: SECRET_TOKEN,
    headerName: "x-private-header",
    allowInsecureTls: true,
    agentAccess: "READ",
  });
  // A catalogue and an allowlist, written the way a refresh would, without
  // contacting anything.
  await db.mcpServerConnection.update({
    where: { id: created.id },
    data: {
      toolCatalog: [
        {
          name: "search",
          description: "Search the docs",
          inputSchema: { type: "object" },
          schemaHash: "hash-search-0123",
          enableable: true,
        },
      ],
      enabledTools: [
        {
          name: "search",
          access: "READ",
          schemaHash: "hash-search-0123",
          state: "ACTIVE",
        },
      ],
      isValid: true,
      lastCheckedAt: new Date(),
    },
  });
  return created.id;
}

beforeAll(async () => {
  const [workspace, otherWorkspace] = await Promise.all([
    db.workspace.create({
      data: { name: `${PREFIX}-workspace`, slug: `${PREFIX}-workspace` },
    }),
    db.workspace.create({
      data: { name: `${PREFIX}-other`, slug: `${PREFIX}-other` },
    }),
  ]);
  workspaceId = workspace.id;
  otherWorkspaceId = otherWorkspace.id;

  readToken = (
    await webhookTokensService.create(workspaceId, "reader", ["agents:read"])
  ).token;
  mcpOnlyToken = (
    await webhookTokensService.create(workspaceId, "mcp-only", [
      "services:read",
      "logs:read",
    ])
  ).token;
  scopelessToken = (await webhookTokensService.create(workspaceId, "ingest"))
    .token;
  otherWorkspaceToken = (
    await webhookTokensService.create(otherWorkspaceId, "other", [
      "agents:read",
    ])
  ).token;
  const revoked = await webhookTokensService.create(workspaceId, "revoked", [
    "agents:read",
  ]);
  await webhookTokensService.revoke(revoked.id, workspaceId);
  revokedToken = revoked.token;

  agentId = (
    await agentsService.createAgent(workspaceId, {
      name: `${PREFIX} agent`,
      instructions: "Summarize the logs.",
      scopes: ["logs:read"],
    })
  ).id;
  otherAgentId = (
    await agentsService.createAgent(otherWorkspaceId, {
      name: `${PREFIX} other agent`,
      instructions: "Other workspace.",
    })
  ).id;

  serverId = await seedServer(workspaceId, `${PREFIX} docs`, "docs");
  otherServerId = await seedServer(
    otherWorkspaceId,
    `${PREFIX} theirs`,
    "docs",
  );

  await appConnectionsService.create(workspaceId, {
    app: "RADARR",
    label: `${PREFIX} movies`,
    baseUrl: APP_URL,
    publicUrl: "https://radarr-public.example.invalid",
    apiKey: API_KEY,
    username: USERNAME,
    allowInsecureTls: false,
    agentAccess: "READ",
  } as Parameters<typeof appConnectionsService.create>[1]);
  await appConnectionsService.create(otherWorkspaceId, {
    app: "SONARR",
    label: `${PREFIX} theirs`,
    baseUrl: APP_URL,
    apiKey: API_KEY,
    allowInsecureTls: false,
  } as Parameters<typeof appConnectionsService.create>[1]);
});

afterAll(async () => {
  await Promise.all([
    db.workspace.delete({ where: { id: workspaceId } }).catch(() => {}),
    db.workspace.delete({ where: { id: otherWorkspaceId } }).catch(() => {}),
  ]);
});

beforeEach(() => {
  vi.mocked(decrypt).mockClear();
  vi.mocked(openMcpClient).mockClear();
  vi.mocked(createConnectionClient).mockClear();
});

const READS: Array<[string, (token: string | null) => Promise<Response>]> = [
  ["GET /agents", (t) => listAgents(request("/api/v1/agents", t))],
  [
    "GET /agents/{id}",
    (t) => getAgent(request("/api/v1/agents/x", t), params({ agentId })),
  ],
  [
    "GET /mcp-servers",
    (t) => listMcpServers(request("/api/v1/mcp-servers", t)),
  ],
  [
    "GET /mcp-servers/{id}",
    (t) =>
      getMcpServer(request("/api/v1/mcp-servers/x", t), params({ serverId })),
  ],
  [
    "GET /app-connections",
    (t) => listAppConnections(request("/api/v1/app-connections", t)),
  ],
];

describe("authentication and scopes", () => {
  it.each(READS)("%s: 401 without a token", async (_name, call) => {
    const response = await call(null);

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("Bearer");
  });

  it.each(READS)(
    "%s: 401 for a revoked, scopeless or unknown token",
    async (_name, call) => {
      for (const token of [revokedToken, scopelessToken, "not-a-token"]) {
        expect((await call(token)).status).toBe(401);
      }
    },
  );

  it.each(READS)(
    "%s: 403 for a token that lacks agents:read",
    async (_name, call) => {
      const response = await call(mcpOnlyToken);
      const body = (await response.json()) as { error: { code: string } };

      expect(response.status).toBe(403);
      expect(body.error.code).toBe("FORBIDDEN");
    },
  );

  it("answers 429 once the token's window is spent, with Retry-After", async () => {
    const limited = (
      await webhookTokensService.create(workspaceId, "limited", ["agents:read"])
    ).token;
    const statuses: number[] = [];
    let last: Response | undefined;
    for (let i = 0; i < 125; i += 1) {
      last = await listAgents(request("/api/v1/agents", limited));
      statuses.push(last.status);
    }

    expect(statuses[0]).toBe(200);
    expect(statuses).toContain(429);
    expect(last!.status).toBe(429);
    expect(Number(last!.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe("reads", () => {
  it("lists the workspace's agents only", async () => {
    const response = await listAgents(request("/api/v1/agents", readToken));
    const body = (await response.json()) as Array<{ id: string }>;

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body.map((agent) => agent.id)).toEqual([agentId]);
  });

  it("returns one agent with its instructions", async () => {
    const response = await getAgent(
      request(`/api/v1/agents/${agentId}`, readToken),
      params({ agentId }),
    );
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      id: agentId,
      instructions: "Summarize the logs.",
      scopes: ["logs:read"],
    });
    expect(body).not.toHaveProperty("systemKey");
    expect(body).not.toHaveProperty("workspaceId");
  });

  it("lists servers with counts and the tool catalogue without schemas", async () => {
    const list = (await (
      await listMcpServers(request("/api/v1/mcp-servers", readToken))
    ).json()) as Array<Record<string, unknown>>;
    const detail = (await (
      await getMcpServer(
        request(`/api/v1/mcp-servers/${serverId}`, readToken),
        params({ serverId }),
      )
    ).json()) as { tools: Array<Record<string, unknown>> };

    expect(list.map((server) => server.id)).toEqual([serverId]);
    expect(list[0]).toMatchObject({
      toolCount: 1,
      enabledCount: 1,
      changedCount: 0,
      agentAccess: "READ",
    });
    expect(detail.tools).toEqual([
      {
        name: "search",
        exposedName: "docs__search",
        description: "Search the docs",
        enabled: { access: "READ", state: "ACTIVE" },
      },
    ]);
  });

  it("lists the workspace's connections without address or login", async () => {
    const body = (await (
      await listAppConnections(request("/api/v1/app-connections", readToken))
    ).json()) as Array<Record<string, unknown>>;

    expect(body).toHaveLength(1);
    expect(Object.keys(body[0]).sort()).toEqual(
      [
        "agentAccess",
        "app",
        "id",
        "isValid",
        "label",
        "lastCheckedAt",
        "lastError",
      ].sort(),
    );
  });
});

describe("workspace isolation", () => {
  it("answers 404 for an agent or a server of another workspace", async () => {
    const agent = await getAgent(
      request(`/api/v1/agents/${otherAgentId}`, readToken),
      params({ agentId: otherAgentId }),
    );
    const server = await getMcpServer(
      request(`/api/v1/mcp-servers/${otherServerId}`, readToken),
      params({ serverId: otherServerId }),
    );
    const missing = await getAgent(
      request("/api/v1/agents/nope", readToken),
      params({ agentId: "nope" }),
    );

    expect(agent.status).toBe(404);
    expect(server.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(await agent.json()).toEqual(await missing.json());
  });

  it("never shows another workspace's rows in a list", async () => {
    const texts = await Promise.all([
      listAgents(request("/api/v1/agents", otherWorkspaceToken)),
      listMcpServers(request("/api/v1/mcp-servers", otherWorkspaceToken)),
      listAppConnections(
        request("/api/v1/app-connections", otherWorkspaceToken),
      ),
    ]).then((responses) => Promise.all(responses.map((r) => r.text())));

    expect(texts[0]).toContain(otherAgentId);
    expect(texts[0]).not.toContain(agentId);
    expect(texts[1]).not.toContain(serverId);
    expect(texts[2]).not.toContain("movies");
  });

  it("leaves the other workspace's rows untouched", async () => {
    expect(
      await db.mcpServerConnection.count({
        where: { workspaceId: otherWorkspaceId },
      }),
    ).toBe(1);
  });
});

describe("no secret, no address, no outbound call", () => {
  it("returns none of the seeded secrets, hints, addresses or logins", async () => {
    const responses = await Promise.all([
      listAgents(request("/api/v1/agents", readToken)),
      getAgent(
        request(`/api/v1/agents/${agentId}`, readToken),
        params({ agentId }),
      ),
      listMcpServers(request("/api/v1/mcp-servers", readToken)),
      getMcpServer(
        request(`/api/v1/mcp-servers/${serverId}`, readToken),
        params({ serverId }),
      ),
      listAppConnections(request("/api/v1/app-connections", readToken)),
    ]);
    const text = (await Promise.all(responses.map((r) => r.text()))).join("\n");

    for (const needle of [
      SECRET_TOKEN,
      API_KEY,
      USERNAME,
      "****",
      "http",
      "lan.invalid",
      "x-private-header",
      "hash-search",
      "inputSchema",
      "schemaHash",
      "allowInsecureTls",
      "encryptedData",
    ]) {
      expect(text, needle).not.toContain(needle);
    }
  });

  it("decrypts nothing and calls nothing outward on any read", async () => {
    for (const [, call] of READS) {
      expect((await call(readToken)).status).toBeLessThan(500);
    }

    expect(decrypt).not.toHaveBeenCalled();
    expect(openMcpClient).not.toHaveBeenCalled();
    expect(createConnectionClient).not.toHaveBeenCalled();
  });

  // Control: the spy does see the dashboard's own read, which does decrypt, so
  // "not called" above is a real assertion and not a mock that hears nothing.
  it("would notice a decrypt (the dashboard list does decrypt)", async () => {
    await appConnectionsService.list(workspaceId);

    expect(decrypt).toHaveBeenCalled();
  });

  // AC-AGT-018: a token reads servers and connections and nothing else, and
  // writes agents only by creating and patching. The routes export a handler
  // per method, so a method that is not exported is a 405 from the framework
  // and a new one shows up here first.
  it("exports exactly the documented methods on the five routes", () => {
    const expected: Array<[Record<string, unknown>, string[]]> = [
      [agentsRoute, ["GET", "POST"]],
      [agentRoute, ["GET", "PATCH"]],
      [serversRoute, ["GET"]],
      [serverRoute, ["GET"]],
      [connectionsRoute, ["GET"]],
    ];
    for (const [routeModule, methods] of expected) {
      const exported = Object.keys(routeModule)
        .filter((key) =>
          ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(key),
        )
        .sort();
      expect(exported).toEqual(methods);
    }
  });
});

// Slice C2: agents:write over REST, and parity with the MCP tools.
describe("agent writes", () => {
  let writeToken: string;
  let writeTokenId: string;

  function send(
    method: "POST" | "PATCH",
    path: string,
    token: string | null,
    body: unknown,
  ): NextRequest {
    const headers = new Headers({ "content-type": "application/json" });
    if (token) headers.set("Authorization", `Bearer ${token}`);
    return new NextRequest(`http://localhost${path}`, {
      method,
      headers,
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  }

  const create = (token: string | null, body: unknown) =>
    createAgentRoute(send("POST", "/api/v1/agents", token, body));
  const patch = (token: string | null, id: string, body: unknown) =>
    patchAgent(
      send("PATCH", `/api/v1/agents/${id}`, token, body),
      params({ agentId: id }),
    );

  beforeAll(async () => {
    const created = await webhookTokensService.create(workspaceId, "writer", [
      "agents:read",
      "agents:write",
      "logs:read",
    ]);
    writeToken = created.token;
    writeTokenId = created.id;
  });

  it("answers 401 without a valid token and 403 with agents:read only", async () => {
    for (const token of [null, revokedToken, scopelessToken, "nope"]) {
      const response = await create(token, { name: "x", instructions: "y" });
      expect(response.status).toBe(401);
      expect((await patch(token, agentId, { name: "x" })).status).toBe(401);
    }
    for (const response of [
      await create(readToken, { name: "x", instructions: "y" }),
      await patch(readToken, agentId, { name: "x" }),
      await create(mcpOnlyToken, { name: "x", instructions: "y" }),
    ]) {
      const body = (await response.json()) as { error: { code: string } };
      expect(response.status).toBe(403);
      expect(body.error.code).toBe("FORBIDDEN");
    }
  });

  it("answers 403 for a token holding agents:write but not agents:read", async () => {
    // The token form refuses this pair, but a row saved before that rule (or
    // by hand) still must not act.
    const created = await webhookTokensService.create(
      workspaceId,
      "write-only",
      ["agents:write"],
    );

    const response = await create(created.token, {
      name: "x",
      instructions: "y",
    });
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(403);
    expect(body.error.code).toBe("AGENTS_READ_REQUIRED");
  });

  it("creates with 201, flags the prompt and carries tokenPromptEdit", async () => {
    const response = await create(writeToken, {
      name: `${PREFIX} created`,
      instructions: "Watch the logs.",
      scopes: ["logs:read"],
    });
    const body = (await response.json()) as {
      id: string;
      scopes: string[];
      tokenPromptEdit: { tokenId: string; pending: boolean };
    };

    expect(response.status).toBe(201);
    expect(body.scopes).toEqual(["logs:read"]);
    expect(body.tokenPromptEdit).toMatchObject({
      tokenId: writeTokenId,
      pending: true,
    });
  });

  it.each([
    ["reportOnCompletion", { reportOnCompletion: true }],
    ["appConnectionIds", { appConnectionIds: ["a"] }],
    ["mcpServerIds", { mcpServerIds: ["s"] }],
    ["isActive", { isActive: false }],
    ["scopes: agents:write", { scopes: ["agents:write"] }],
    ["scopes: apps:read", { scopes: ["apps:read"] }],
    ["an unknown key", { acknowledgeTokenEdit: true }],
  ])("answers 400 on create with %s", async (_label, extra) => {
    const response = await create(writeToken, {
      name: `${PREFIX} bad`,
      instructions: "x",
      ...extra,
    });
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(400);
    expect(body.error.code).toBe("VALIDATION_FAILED");
  });

  it.each([
    ["isActive: true", { isActive: true }],
    ["an empty patch", {}],
    ["reportOnCompletion", { reportOnCompletion: true }],
    ["a target", { mcpServerIds: ["s"] }],
    ["a body that is not JSON", "not json"],
  ])("answers 400 on update with %s", async (_label, body) => {
    expect((await patch(writeToken, agentId, body)).status).toBe(400);
  });

  it("refuses beyond-the-token scopes with 403 and AGENT_EXCEEDS_TOKEN", async () => {
    const response = await create(writeToken, {
      name: `${PREFIX} too much`,
      instructions: "x",
      scopes: ["mail:write"],
    });
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(403);
    expect(body.error.code).toBe("AGENT_EXCEEDS_TOKEN");
  });

  it("answers 404 for another workspace's agent and leaves it untouched", async () => {
    const before = await agentsService.getAgent(otherWorkspaceId, otherAgentId);
    const response = await patch(writeToken, otherAgentId, {
      name: "mine now",
    });

    expect(response.status).toBe(404);
    expect(
      await agentsService.getAgent(otherWorkspaceId, otherAgentId),
    ).toEqual(before);
  });

  it("answers 409 AGENT_SCHEDULED for a prompt edit of a scheduled agent", async () => {
    const scheduled = await agentsService.createAgent(workspaceId, {
      name: `${PREFIX} scheduled`,
      instructions: "Scheduled.",
      scopes: ["logs:read"],
    });
    await schedulesService.createSchedule(workspaceId, scheduled.id, {
      name: "Hourly",
      kind: "INTERVAL",
      intervalSeconds: 3600,
      timeZone: "UTC",
    });

    const refused = await patch(writeToken, scheduled.id, {
      instructions: "new text",
    });
    const body = (await refused.json()) as { error: { code: string } };
    const described = await patch(writeToken, scheduled.id, {
      description: "fine",
    });

    expect(refused.status).toBe(409);
    expect(body.error.code).toBe("AGENT_SCHEDULED");
    expect(described.status).toBe(200);
  });

  it("answers 409 AGENT_NAME_CONFLICT for a taken name", async () => {
    const response = await create(writeToken, {
      name: `${PREFIX} agent`,
      instructions: "x",
    });
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(409);
    expect(body.error.code).toBe("AGENT_NAME_CONFLICT");
  });

  it("creates the same agent through MCP and REST", async () => {
    const tool = TOKEN_ONLY_TOOLS.find(
      (entry) => entry.name === "agent_create",
    )!;
    const input = {
      instructions: "Same on both surfaces.",
      description: "Parity",
      scopes: ["logs:read"],
      maxSteps: 6,
    };

    const rest = (await (
      await create(writeToken, { ...input, name: `${PREFIX} parity rest` })
    ).json()) as Record<string, unknown>;
    const result = await tool.invoke(
      { ...input, name: `${PREFIX} parity mcp` },
      {
        workspaceId,
        scopes: ["agents:read", "agents:write", "logs:read"],
        tokenId: writeTokenId,
        tokenName: "writer",
      },
    );
    const mcp = JSON.parse(
      (result.content[0] as { text: string }).text,
    ) as Record<string, unknown>;

    expect(result.isError).not.toBe(true);
    // Everything but the identity, the name and the clock-stamped fields.
    const shape = (value: Record<string, unknown>) => ({
      ...value,
      id: undefined,
      name: undefined,
      createdAt: undefined,
      updatedAt: undefined,
      tokenPromptEdit: {
        ...(value.tokenPromptEdit as object),
        at: undefined,
      },
    });
    expect(shape(mcp)).toEqual(shape(rest));

    const surfaces = (
      await db.activity.findMany({
        where: { workspaceId, operatorId: writeTokenId, entityType: "agent" },
      })
    ).map(
      (entry) => (JSON.parse(entry.details!) as { surface: string }).surface,
    );
    expect(surfaces).toEqual(expect.arrayContaining(["rest", "mcp"]));
  });

  it("reaches no server, app or decryption", async () => {
    vi.mocked(decrypt).mockClear();
    await create(writeToken, { name: `${PREFIX} quiet`, instructions: "x" });

    expect(decrypt).not.toHaveBeenCalled();
    expect(openMcpClient).not.toHaveBeenCalled();
    expect(createConnectionClient).not.toHaveBeenCalled();
  });
});
