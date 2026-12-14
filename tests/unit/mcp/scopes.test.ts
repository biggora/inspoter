import { describe, expect, it, vi } from "vitest";

// Tool modules reach the service layer, which constructs the Prisma client and
// reads env at import time. Neither is exercised here — only which tools get
// registered for a given scope set.
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/config/env", () => ({
  env: { LIST_PAGE_SIZE: 50, MAIL_SEND_RATE_LIMIT: 10 },
}));

import {
  hasScope,
  hasTokenScope,
  isMcpScope,
  isTokenScope,
  MCP_SCOPES,
  parseScopes,
  parseTokenScopes,
  TOKEN_ONLY_SCOPES,
  TOKEN_SCOPES,
} from "@/lib/mcp/scopes";
import { ALL_TOOLS, selectTokenOnlyTools, selectTools } from "@/lib/mcp/server";
import { TOKEN_ONLY_TOOLS } from "@/lib/mcp/tools/agent-config";

describe("MCP scopes", () => {
  it("recognizes every declared scope and nothing else", () => {
    for (const scope of MCP_SCOPES) {
      expect(isMcpScope(scope)).toBe(true);
    }
    expect(isMcpScope("mail:delete")).toBe(false);
    expect(isMcpScope("")).toBe(false);
  });

  it("drops unknown persisted values instead of trusting them", () => {
    expect(parseScopes(["mail:read", "mail:admin", "logs:read"])).toEqual([
      "mail:read",
      "logs:read",
    ]);
    expect(parseScopes([])).toEqual([]);
  });

  it("checks a single required scope", () => {
    expect(hasScope(["mail:read"], "mail:read")).toBe(true);
    expect(hasScope(["mail:read"], "mail:write")).toBe(false);
    expect(hasScope([], "logs:read")).toBe(false);
  });
});

describe("tool selection", () => {
  it("exposes no tool at all to a token without scopes", () => {
    expect(selectTools([])).toEqual([]);
  });

  it("exposes every tool to a token holding every scope", () => {
    expect(selectTools(MCP_SCOPES).length).toBe(ALL_TOOLS.length);
  });

  it("hides mail writes from a read-only mail token", () => {
    const names = selectTools(["mail:read"]).map((tool) => tool.name);

    expect(names).toContain("mail_search");
    expect(names).toContain("mail_get");
    expect(names).not.toContain("mail_send");
    expect(names).not.toContain("mail_draft_save");
  });

  it("keeps domains independent", () => {
    const names = selectTools(["logs:read"]).map((tool) => tool.name);

    expect(names).toEqual(["logs_search"]);
  });

  // Read-only sections: the absence of a write scope is the guarantee, so it
  // is pinned rather than left to the reader of scopes.ts.
  it.each([
    ["activity", "activity:read", ["activity_search"]],
    ["domains", "domains:read", ["domains_list", "dns_records_list"]],
  ] as const)("gives %s exactly its read tools", (_domain, scope, expected) => {
    expect(
      selectTools([scope])
        .map((tool) => tool.name)
        .sort(),
    ).toEqual([...expected].sort());
    expect(MCP_SCOPES).not.toContain(`${_domain}:write`);
  });

  // AC-MSG-018: an agent may build the Messages section but never demolish it —
  // deleting a category takes every channel and message inside it with it. The
  // guarantee is the absence of a tool, so it is pinned as an exact catalogue:
  // adding a delete tool later has to fail here first.
  it("gives a full-scope Messages token exactly the twelve non-destructive tools", () => {
    const names = selectTools(["messages:read", "messages:write"])
      .map((tool) => tool.name)
      .sort();

    expect(names).toEqual([
      "channel_webhook_create",
      "channel_webhook_revoke",
      "channel_webhooks_list",
      "message_categories_list",
      "message_category_create",
      "message_category_rename",
      "message_channel_create",
      "message_channel_get",
      "message_channel_mark_read",
      "message_channel_rename",
      "message_send",
      "messages_list",
    ]);
  });

  // The same rule, applied to the domains that gained a delete tool: an agent
  // removes leaves (a card, a checklist item, a bookmark, a label), never a
  // container whose deletion would cascade to content it cannot see. These are
  // absence guarantees, so each is pinned by name.
  it.each([
    [
      "kanban",
      ["kanban:read", "kanban:write"],
      ["kanban_board_delete", "kanban_column_delete"],
    ],
    [
      "bookmarks",
      ["bookmarks:read", "bookmarks:write"],
      ["bookmark_category_delete"],
    ],
    [
      "mail",
      ["mail:read", "mail:write"],
      ["mail_account_delete", "mail_account_create"],
    ],
    // A note folder takes every note inside it, so only the leaf is deletable.
    ["notes", ["notes:read", "notes:write"], ["note_folder_delete"]],
  ] as const)(
    "never gives a full-scope %s token a cascading delete",
    (_domain, scopes, forbidden) => {
      const names = selectTools([...scopes]).map((tool) => tool.name);

      for (const name of forbidden) expect(names).not.toContain(name);
    },
  );

  it("declares a known scope for every tool and no duplicate names", () => {
    const names = ALL_TOOLS.map((tool) => tool.name);

    expect(new Set(names).size).toBe(names.length);
    for (const tool of ALL_TOOLS) {
      expect(isMcpScope(tool.scope)).toBe(true);
    }
  });
});

// FR-AGT-007 / AC-AGT-015 and AC-AGT-018: the assistant-configuration scopes
// and tools are pinned by name, so adding a scope or a tool changes this file
// first.
describe("token-only scopes and tools", () => {
  it("keeps the token-only scopes apart from MCP_SCOPES", () => {
    const overlap = TOKEN_ONLY_SCOPES.filter((scope) =>
      (MCP_SCOPES as readonly string[]).includes(scope),
    );

    expect(overlap).toEqual([]);
    expect([...TOKEN_ONLY_SCOPES]).toEqual(["agents:read", "agents:write"]);
    expect(TOKEN_SCOPES).toHaveLength(MCP_SCOPES.length + 2);
    expect(TOKEN_SCOPES).toEqual([...MCP_SCOPES, ...TOKEN_ONLY_SCOPES]);
  });

  it("parses token scopes without widening the MCP parser", () => {
    const input = [
      "logs:read",
      "agents:read",
      "agents:write",
      "agents:admin",
      "mail:delete",
    ];

    expect(parseTokenScopes(input)).toEqual([
      "logs:read",
      "agents:read",
      "agents:write",
    ]);
    expect(parseScopes(input)).toEqual(["logs:read"]);
    expect(isTokenScope("agents:read")).toBe(true);
    expect(isTokenScope("agents:write")).toBe(true);
    expect(isMcpScope("agents:read")).toBe(false);
    expect(isMcpScope("agents:write")).toBe(false);
    expect(hasTokenScope(["agents:read"], "agents:read")).toBe(true);
    expect(hasTokenScope(["logs:read"], "agents:read")).toBe(false);
  });

  it("gives agents:read exactly the five read tools", () => {
    expect(
      selectTokenOnlyTools(["agents:read"], { loopback: false })
        .map((tool) => tool.name)
        .sort(),
    ).toEqual([
      "agent_get",
      "agents_list",
      "app_connections_list",
      "mcp_server_get",
      "mcp_servers_list",
    ]);
    expect(selectTokenOnlyTools(TOKEN_SCOPES, { loopback: false })).toEqual([
      ...TOKEN_ONLY_TOOLS,
    ]);
  });

  it("gives agents:write exactly the two write tools, and the full token seven", () => {
    expect(
      selectTokenOnlyTools(["agents:write"], { loopback: false })
        .map((tool) => tool.name)
        .sort(),
    ).toEqual(["agent_create", "agent_update"]);
    expect(
      selectTokenOnlyTools(TOKEN_SCOPES, { loopback: false })
        .map((tool) => tool.name)
        .sort(),
    ).toEqual([
      "agent_create",
      "agent_get",
      "agent_update",
      "agents_list",
      "app_connections_list",
      "mcp_server_get",
      "mcp_servers_list",
    ]);
  });

  it("gives agents:write alone none of the read tools", () => {
    const names = selectTokenOnlyTools(["agents:write"], {
      loopback: false,
    }).map((tool) => tool.name);

    for (const readTool of [
      "agent_get",
      "agents_list",
      "app_connections_list",
      "mcp_server_get",
      "mcp_servers_list",
    ]) {
      expect(names).not.toContain(readTool);
    }
  });

  it("gives no token-only tool to a token without agents:read or on loopback", () => {
    expect(selectTokenOnlyTools(MCP_SCOPES, { loopback: false })).toEqual([]);
    expect(selectTokenOnlyTools([], { loopback: false })).toEqual([]);
    expect(selectTokenOnlyTools(TOKEN_SCOPES, { loopback: true })).toEqual([]);
  });

  it("keeps every token-only tool out of ALL_TOOLS and selectTools", () => {
    const agentReachable = new Set(ALL_TOOLS.map((tool) => tool.name));

    for (const tool of TOKEN_ONLY_TOOLS) {
      expect(agentReachable.has(tool.name), tool.name).toBe(false);
      expect(isTokenScope(tool.scope)).toBe(true);
      expect(isMcpScope(tool.scope), tool.name).toBe(false);
    }
    expect(
      selectTools(TOKEN_SCOPES as never).map((tool) => tool.name),
    ).not.toEqual(expect.arrayContaining(TOKEN_ONLY_TOOLS.map((t) => t.name)));
  });

  // Absence guarantees: none of these exists on either surface, so adding one
  // has to fail here first. A server or a connection carries a secret or opens
  // access to the LAN (D-25), so a token only reads them.
  it("carries no configuration write, run, refresh or delete tool", () => {
    const names = new Set(
      [...ALL_TOOLS, ...TOKEN_ONLY_TOOLS].map((tool) => tool.name),
    );

    for (const forbidden of [
      "agent_delete",
      "agent_run_start",
      "mcp_server_create",
      "mcp_server_update",
      "mcp_server_delete",
      "mcp_server_refresh",
      "mcp_server_tools_set",
      "app_connection_create",
      "app_connection_update",
      "app_connection_delete",
      "app_connection_test",
      "skill_create",
      "agent_schedule_create",
    ]) {
      expect(names.has(forbidden), forbidden).toBe(false);
    }
  });

  it("declares unique names across both catalogues", () => {
    const names = [...ALL_TOOLS, ...TOKEN_ONLY_TOOLS].map((tool) => tool.name);

    expect(new Set(names).size).toBe(names.length);
  });
});
