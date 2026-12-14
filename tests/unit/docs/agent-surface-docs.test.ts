import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { HELP_ARTICLES } from "@/components/help/help-articles";
import { ALL_TOOLS } from "@/lib/mcp/server";
import { TOKEN_SCOPES } from "@/lib/mcp/scopes";
import { TOKEN_ONLY_TOOLS } from "@/lib/mcp/tools/agent-config";
import enHelp from "@/messages/en/help.json";
import lvHelp from "@/messages/lv/help.json";
import ruHelp from "@/messages/ru/help.json";
import enSettings from "@/messages/en/settings.json";
import lvSettings from "@/messages/lv/settings.json";
import ruSettings from "@/messages/ru/settings.json";

// AC-AGT-021: every MCP tool, every token scope and every /api/v1 path is
// described in the README and the skill, and the in-app help exists in en, ru
// and lv. A name is matched as a backtick-delimited token, because several
// are substrings of others (servers_list in mcp_servers_list, /api/v1/agents
// in /api/v1/agents/{agentId}).

const ROOT = process.cwd();
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");

const README = read("README.md");
const SKILL = read("skills/inspoter/SKILL.md");
const MCP_TOOLS_DOC = read("skills/inspoter/references/mcp-tools.md");
const REST_DOC = read("skills/inspoter/references/rest-api.md");
const spec = JSON.parse(read("specs/openapi.json")) as {
  paths: Record<string, Record<string, unknown>>;
};

function documents(doc: string, name: string): boolean {
  return doc.includes(`\`${name}\``);
}

function v1RouteFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return v1RouteFiles(full);
    return entry.name === "route.ts" ? [full] : [];
  });
}

const toolNames = [...ALL_TOOLS, ...TOKEN_ONLY_TOOLS].map((tool) => tool.name);
const v1Paths = v1RouteFiles(path.join(ROOT, "src/app/api/v1")).map(
  (file) =>
    "/api/" +
    path
      .relative(path.join(ROOT, "src/app/api"), path.dirname(file))
      .split(path.sep)
      .map((segment) => segment.replace(/^\[(.+)\]$/, "{$1}"))
      .join("/"),
);

describe("agent surface documentation", () => {
  it("has no duplicate tool names to hide a missing one behind", () => {
    expect(new Set(toolNames).size).toBe(toolNames.length);
    expect(toolNames.length).toBeGreaterThan(0);
  });

  it("lists every MCP tool in the README and in references/mcp-tools.md", () => {
    expect(toolNames.filter((name) => !documents(README, name))).toEqual([]);
    expect(toolNames.filter((name) => !documents(MCP_TOOLS_DOC, name))).toEqual(
      [],
    );
  });

  it("names every token scope in the README and in the skill", () => {
    const scopes = [...TOKEN_SCOPES];
    expect(scopes.filter((scope) => !documents(README, scope))).toEqual([]);
    expect(scopes.filter((scope) => !documents(MCP_TOOLS_DOC, scope))).toEqual(
      [],
    );
    // SKILL.md lists the grantable scopes in a bare block, not in backticks.
    expect(scopes.filter((scope) => !SKILL.includes(scope))).toEqual([]);
  });

  it("states the same tool, scope and path counts everywhere", () => {
    const operations = Object.values(spec.paths).reduce(
      (sum, item) =>
        sum + Object.keys(item).filter((key) => key !== "parameters").length,
      0,
    );
    const paths = Object.keys(spec.paths).length;
    const tools = toolNames.length;
    const scopes = TOKEN_SCOPES.length;

    const claims: Array<[string, string, string]> = [
      ["README tools", README, `Всего ${tools} инструмент`],
      ["README scopes", README, `на ${scopes} прав`],
      ["README paths", README, `всех ${paths} путей`],
      ["SKILL tools", SKILL, `${tools} tools`],
      ["SKILL paths", SKILL, `${paths} paths`],
      ["SKILL operations", SKILL, `${operations} operations`],
      ["mcp-tools.md", MCP_TOOLS_DOC, `All ${tools} tools`],
      [
        "rest-api.md",
        REST_DOC,
        `**${paths} paths and ${operations} operations**`,
      ],
    ];
    for (const [label, doc, text] of claims) {
      expect(doc.includes(text), `${label} should say "${text}"`).toBe(true);
    }
  });

  it("lists every /api/v1 path in references/rest-api.md", () => {
    expect(v1Paths.filter((route) => !documents(REST_DOC, route))).toEqual([]);
  });

  it("groups every /api/v1 family in the README", () => {
    const families = new Set(
      v1Paths.map((route) => `/api/v1/${route.split("/")[3]}/**`),
    );
    expect(
      [...families].filter((family) => !documents(README, family)),
    ).toEqual([]);
  });

  it("tags the assistant configuration operations in the OpenAPI spec", () => {
    for (const route of v1Paths.filter((p) =>
      /^\/api\/v1\/(agents|mcp-servers|app-connections)/.test(p),
    )) {
      const item = spec.paths[route] as Record<string, { tags?: string[] }>;
      expect(item.get?.tags, route).toContain("Assistant configuration");
    }
  });
});

describe("assistant configuration help", () => {
  const agentTools = TOKEN_ONLY_TOOLS.map((tool) => tool.name);
  const locales = [
    ["en", enHelp, enSettings],
    ["ru", ruHelp, ruSettings],
    ["lv", lvHelp, lvSettings],
  ] as const;

  it("documents a read-only management API on the agents article", () => {
    const article = HELP_ARTICLES.find((entry) => entry.slug === "agents");
    expect(article?.managementApi?.endpoint).toBe("GET /api/v1/agents");
  });

  describe.each(locales)("%s", (_locale, help, settings) => {
    const messages = help as Record<string, unknown>;

    it("has the article intro and field list", () => {
      expect(messages.agentsManagementApiIntro).toBeTypeOf("string");
      expect(Array.isArray(messages.agentsManagementApiFields)).toBe(true);
    });

    it("names every token-only tool and scope in the field list", () => {
      const text = (messages.agentsManagementApiFields as string[]).join("\n");
      expect(agentTools.filter((name) => !text.includes(name))).toEqual([]);
      expect(text).toContain("agents:read");
    });

    it("titles the permission group and explains it", () => {
      const strings = settings as Record<string, unknown>;
      expect(strings.scopeGroupAgents).toBeTypeOf("string");
      expect(strings.scopeGroupAgentsHint).toBeTypeOf("string");
    });
  });
});
