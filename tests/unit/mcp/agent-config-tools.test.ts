import { beforeEach, describe, expect, it, vi } from "vitest";

// AC-AGT-016: the five read tools answer exactly the documented keys and no
// secret, masked hint, address, header name or username, and the read path
// never decrypts. The service layer is exercised over a stubbed Prisma client
// that holds the secret-bearing columns a careless select would return; the
// stubs ignore `select`, so only the code's own projection stands between a
// column and the answer.

const decrypt = vi.hoisted(() => vi.fn());
vi.mock("@/lib/crypto/credentials", () => ({
  decrypt,
  encrypt: vi.fn(),
  isEncryptionConfigured: vi.fn(() => true),
  maskSecret: vi.fn(() => "****abcd"),
}));

const SECRET = "tok-super-secret-value";
const HINT = "****abcd";
const URL_TEXT = "http://192.168.1.50:7878/api?key=leak";
const USERNAME = "admin-login";
const BLOB = "ciphertext-blob";
const NOW = new Date("2026-12-14T10:00:00.000Z");

const rows = vi.hoisted(() => ({
  agent: [] as unknown[],
  mcp: [] as unknown[],
  app: [] as unknown[],
}));

vi.mock("@/lib/db", () => ({
  db: {
    agent: {
      findMany: vi.fn(async () => rows.agent),
      findFirst: vi.fn(async () => rows.agent[0] ?? null),
    },
    mcpServerConnection: {
      findMany: vi.fn(async () => rows.mcp),
      findFirst: vi.fn(async () => rows.mcp[0] ?? null),
    },
    appConnection: {
      findMany: vi.fn(async () => rows.app),
    },
  },
}));
vi.mock("@/lib/config/env", () => ({
  env: { LIST_PAGE_SIZE: 50, MAIL_SEND_RATE_LIMIT: 10 },
}));

import { TOKEN_ONLY_TOOLS } from "@/lib/mcp/tools/agent-config";
import type { TokenToolContext } from "@/lib/mcp/tool";

const ctx: TokenToolContext = {
  workspaceId: "ws-1",
  scopes: ["agents:read"],
  tokenId: "tok-1",
  tokenName: "reader",
};

function tool(name: string) {
  const found = TOKEN_ONLY_TOOLS.find((entry) => entry.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await tool(name).invoke(args, ctx);
  const text = (result.content[0] as { text: string }).text;
  return { isError: result.isError === true, text };
}

function keys(value: unknown): string[] {
  return Object.keys(value as object).sort();
}

const CATALOG = [
  {
    name: "search",
    description: "Search things",
    inputSchema: { type: "object" },
    schemaHash: "h-search",
    enableable: true,
  },
  {
    name: "drop",
    description: "Drop things",
    inputSchema: { type: "object" },
    schemaHash: "h-drop",
    enableable: true,
  },
];

beforeEach(() => {
  decrypt.mockReset();
  rows.agent = [
    {
      id: "agent-1",
      name: "Night watch",
      description: null,
      scopes: ["logs:read", "future:scope"],
      appConnectionIds: [],
      mcpServerIds: [],
      isActive: true,
      reportOnCompletion: false,
      lastRunAt: null,
      updatedAt: NOW,
      tokenPromptEditAt: null,
      tokenPromptEditTokenId: null,
      tokenPromptEditPending: false,
      _count: { skills: 1 },
      instructions: "Summarize.",
      maxSteps: 8,
      maxTokens: 4000,
      timeoutSeconds: 120,
      createdAt: NOW,
      skills: [
        {
          position: 0,
          skill: { id: "s1", name: "Skill", description: "d", isActive: true },
        },
      ],
      // Columns that must never surface.
      systemKey: "executive-briefs",
      workspaceId: "ws-1",
      normalizedName: "night watch",
    },
  ];
  rows.mcp = [
    {
      id: "srv-1",
      label: "Docs",
      prefix: "docs",
      agentAccess: "READ",
      isValid: true,
      lastCheckedAt: NOW,
      lastError: null,
      toolsRefreshedAt: NOW,
      toolCatalog: CATALOG,
      enabledTools: [
        {
          name: "search",
          access: "READ",
          schemaHash: "h-search",
          state: "ACTIVE",
        },
        { name: "drop", access: "WRITE", schemaHash: "old", state: "CHANGED" },
      ],
      // Columns that must never surface.
      url: URL_TEXT,
      headerName: "x-api-key",
      maskedHint: HINT,
      encryptedData: BLOB,
      iv: "iv",
      authTag: "tag",
      allowInsecureTls: true,
    },
  ];
  rows.app = [
    {
      id: "app-1",
      app: "RADARR",
      label: "Movies",
      agentAccess: "READ",
      isValid: false,
      lastCheckedAt: NOW,
      lastError: "UNREACHABLE",
      baseUrl: URL_TEXT,
      publicUrl: URL_TEXT,
      maskedHint: HINT,
      encryptedData: SECRET,
      username: USERNAME,
    },
  ];
});

function expectNoLeak(text: string) {
  for (const needle of [
    SECRET,
    HINT,
    "****",
    "http",
    USERNAME,
    BLOB,
    "x-api-key",
    "executive-briefs",
    "h-search",
    "inputSchema",
    "schemaHash",
  ]) {
    expect(text, needle).not.toContain(needle);
  }
}

describe("agent-config read tools", () => {
  it("agents_list answers exactly the summary keys", async () => {
    const { text, isError } = await call("agents_list");
    const [agent] = JSON.parse(text) as Record<string, unknown>[];

    expect(isError).toBe(false);
    expect(keys(agent)).toEqual(
      [
        "appConnectionIds",
        "description",
        "id",
        "isActive",
        "lastRunAt",
        "mcpServerIds",
        "name",
        "reportOnCompletion",
        "scopes",
        "skillCount",
        "tokenPromptEdit",
        "updatedAt",
      ].sort(),
    );
    // Unknown stored scopes are dropped, as in the dashboard.
    expect(agent.scopes).toEqual(["logs:read"]);
    // No token has edited this agent.
    expect(agent.tokenPromptEdit).toBeNull();
    expectNoLeak(text);
  });

  it("agents_list shows who edited the prompt, and whether it is unreviewed", async () => {
    Object.assign(rows.agent[0] as object, {
      tokenPromptEditAt: NOW,
      tokenPromptEditTokenId: "tok-1",
      tokenPromptEditPending: true,
    });
    const { text } = await call("agents_list");
    const [agent] = JSON.parse(text) as Record<string, unknown>[];

    expect(agent.tokenPromptEdit).toEqual({
      tokenId: "tok-1",
      at: NOW.toISOString(),
      pending: true,
    });
    expect(keys(agent.tokenPromptEdit)).toEqual(["at", "pending", "tokenId"]);
  });

  it("agent_get adds exactly the detail keys", async () => {
    const { text } = await call("agent_get", { agentId: "agent-1" });
    const agent = JSON.parse(text) as Record<string, unknown>;

    expect(keys(agent)).toEqual(
      [
        "appConnectionIds",
        "createdAt",
        "description",
        "id",
        "instructions",
        "isActive",
        "lastRunAt",
        "maxSteps",
        "maxTokens",
        "mcpServerIds",
        "name",
        "reportOnCompletion",
        "scopes",
        "skillCount",
        "skills",
        "timeoutSeconds",
        "tokenPromptEdit",
        "updatedAt",
      ].sort(),
    );
    expectNoLeak(text);
  });

  it("agent_get on an unknown id is a tool error, not a throw", async () => {
    rows.agent = [];
    const { isError, text } = await call("agent_get", { agentId: "nope" });

    expect(isError).toBe(true);
    expect(text).toBe("Resource not found.");
  });

  it("mcp_servers_list answers exactly the server keys", async () => {
    const { text } = await call("mcp_servers_list");
    const [server] = JSON.parse(text) as Record<string, unknown>[];

    expect(keys(server)).toEqual(
      [
        "agentAccess",
        "changedCount",
        "enabledCount",
        "id",
        "isValid",
        "label",
        "lastCheckedAt",
        "lastError",
        "prefix",
        "toolCount",
        "toolsRefreshedAt",
      ].sort(),
    );
    expect(server).toMatchObject({
      toolCount: 2,
      enabledCount: 1,
      changedCount: 1,
    });
    expectNoLeak(text);
  });

  it("mcp_server_get adds only name, exposedName, description and enabled per tool", async () => {
    const { text } = await call("mcp_server_get", { serverId: "srv-1" });
    const server = JSON.parse(text) as {
      tools: Record<string, unknown>[];
    } & Record<string, unknown>;

    expect(keys(server)).toEqual(
      [
        "agentAccess",
        "changedCount",
        "enabledCount",
        "id",
        "isValid",
        "label",
        "lastCheckedAt",
        "lastError",
        "prefix",
        "toolCount",
        "tools",
        "toolsRefreshedAt",
      ].sort(),
    );
    expect(server.tools).toHaveLength(2);
    for (const entry of server.tools) {
      expect(keys(entry)).toEqual(
        ["description", "enabled", "exposedName", "name"].sort(),
      );
    }
    expect(server.tools[0]).toMatchObject({
      name: "search",
      exposedName: "docs__search",
      enabled: { access: "READ", state: "ACTIVE" },
    });
    expectNoLeak(text);
  });

  it("mcp_server_get on an unknown id is a tool error", async () => {
    rows.mcp = [];
    const { isError } = await call("mcp_server_get", { serverId: "nope" });

    expect(isError).toBe(true);
  });

  it("app_connections_list answers exactly the connection keys", async () => {
    const { text } = await call("app_connections_list");
    const [connection] = JSON.parse(text) as Record<string, unknown>[];

    expect(keys(connection)).toEqual(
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
    expectNoLeak(text);
  });

  it("never decrypts a credential on any read", async () => {
    await call("agents_list");
    await call("agent_get", { agentId: "agent-1" });
    await call("mcp_servers_list");
    await call("mcp_server_get", { serverId: "srv-1" });
    await call("app_connections_list");

    expect(decrypt).not.toHaveBeenCalled();
  });
});
