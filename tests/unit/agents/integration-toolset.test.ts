import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppIntegration } from "@/generated/prisma/client";
import type { AppToolDefinition } from "@/lib/agents/integrations/catalog";
import type { AgentToolBinding } from "@/lib/agents/tools";

const { findMany } = vi.hoisted(() => ({
  findMany: vi.fn<(args: unknown) => Promise<unknown[]>>(),
}));

vi.mock("@/lib/db", () => ({ db: { appConnection: { findMany } } }));

const { resolveIntegrationToolset } =
  await import("@/lib/agents/integrations/resolve");
const { APP_TOOL_NAMES } = await import("@/lib/agents/integrations/catalog");
const { ALL_TOOLS } = await import("@/lib/mcp/server");
const { managementAgentTools } = await import("@/lib/agents/management-tools");

function fakeTool(
  name: string,
  apps: AppIntegration[],
  access: "READ" | "WRITE",
  seen: Record<string, string[]>,
): AppToolDefinition {
  return {
    name,
    apps,
    access,
    bind(connections) {
      seen[name] = connections.map((c) => c.id);
      return { name } as unknown as AgentToolBinding;
    },
  };
}

let seen: Record<string, string[]>;
let catalog: AppToolDefinition[];

function snapshot(access: "READ" | "WRITE", app: AppIntegration = "SEERR") {
  return { apps: [{ id: "c1", app, label: "Stored", access }] };
}

function live(
  agentAccess: "NONE" | "READ" | "WRITE",
  app: AppIntegration = "SEERR",
) {
  findMany.mockResolvedValue([{ id: "c1", app, label: "Live", agentAccess }]);
}

beforeEach(() => {
  vi.clearAllMocks();
  seen = {};
  catalog = [
    fakeTool("fake_read", ["SEERR", "RADARR"], "READ", seen),
    fakeTool("fake_write", ["SEERR"], "WRITE", seen),
  ];
});

async function names(snap: ReturnType<typeof snapshot>) {
  const tools = await resolveIntegrationToolset("ws-1", snap, catalog);
  return tools.map((tool) => tool.name);
}

describe("resolveIntegrationToolset", () => {
  it("returns nothing and never queries for an empty snapshot", async () => {
    expect(
      await resolveIntegrationToolset("ws-1", { apps: [] }, catalog),
    ).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it("scopes the live lookup to the workspace and the snapshot ids", async () => {
    live("WRITE");
    await names(snapshot("WRITE"));
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0]).toMatchObject({
      where: { workspaceId: "ws-1", id: { in: ["c1"] } },
    });
  });

  it("gives a READ connection only the read tool", async () => {
    live("WRITE");
    expect(await names(snapshot("READ"))).toEqual(["fake_read"]);
  });

  it("gives a WRITE connection both tools, with the connection bound", async () => {
    live("WRITE");
    expect(await names(snapshot("WRITE"))).toEqual(["fake_read", "fake_write"]);
    expect(seen).toEqual({ fake_read: ["c1"], fake_write: ["c1"] });
  });

  it("drops a connection deleted since the run was created", async () => {
    findMany.mockResolvedValue([]);
    expect(await names(snapshot("WRITE"))).toEqual([]);
  });

  it("drops the write tool when the connection was lowered live", async () => {
    live("READ");
    expect(await names(snapshot("WRITE"))).toEqual(["fake_read"]);
  });

  it("drops everything when the connection was closed live", async () => {
    live("NONE");
    expect(await names(snapshot("WRITE"))).toEqual([]);
  });

  it("does not add the write tool when the connection was raised live", async () => {
    live("WRITE");
    expect(await names(snapshot("READ"))).toEqual(["fake_read"]);
  });

  it("clamps a live grant to the app's ceiling", async () => {
    live("WRITE", "RADARR");
    // fake_write does not list RADARR, but fake_read must still be bound.
    expect(await names(snapshot("WRITE", "RADARR"))).toEqual(["fake_read"]);
  });

  it("does not bind a write tool on an app whose ceiling is READ", async () => {
    catalog.push(
      fakeTool("fake_write_any", ["SEERR", "RADARR"], "WRITE", seen),
    );
    live("WRITE", "RADARR");
    expect(await names(snapshot("WRITE", "RADARR"))).toEqual(["fake_read"]);
    expect(seen.fake_write_any).toBeUndefined();
  });

  it("omits a tool with no eligible connection", async () => {
    live("WRITE", "RADARR");
    expect(await names(snapshot("READ", "RADARR"))).toEqual(["fake_read"]);
    expect(seen.fake_write).toBeUndefined();
  });

  it("binds only the connections eligible for each tool", async () => {
    findMany.mockResolvedValue([
      { id: "a", app: "SEERR", label: "A", agentAccess: "WRITE" },
      { id: "b", app: "RADARR", label: "B", agentAccess: "WRITE" },
    ]);
    const tools = await resolveIntegrationToolset(
      "ws-1",
      {
        apps: [
          { id: "a", app: "SEERR", label: "A", access: "WRITE" },
          { id: "b", app: "RADARR", label: "B", access: "WRITE" },
        ],
      },
      catalog,
    );
    expect(tools).toHaveLength(2);
    expect(seen).toEqual({ fake_read: ["a", "b"], fake_write: ["a"] });
  });
});

describe("APP_TOOL_NAMES", () => {
  it("are valid tool names that collide with no other catalogue", () => {
    const taken = new Set([
      ...ALL_TOOLS.map((tool) => tool.name),
      ...managementAgentTools.map((tool) => tool.name),
    ]);
    // Not vacuous: the guard must run on the real names (slice A2 phase 1).
    expect(APP_TOOL_NAMES).toHaveLength(6);
    for (const name of APP_TOOL_NAMES) {
      expect(name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
      expect(name).not.toContain("__");
      expect(taken.has(name)).toBe(false);
    }
    expect(new Set(APP_TOOL_NAMES).size).toBe(APP_TOOL_NAMES.length);
  });
});
