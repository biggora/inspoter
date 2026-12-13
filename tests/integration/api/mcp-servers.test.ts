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
import type { AuthContext } from "@/lib/auth/dal";
import type { Operator } from "@/generated/prisma/client";
import { db } from "@/lib/db";
process.env.CREDENTIAL_ENCRYPTION_KEY ??=
  "7d65bff94a983c4052b8fce4bbc9ed8a50c4c014fca6c22121a2662d9e9a2bea";

import { startFake, TOKEN, type Fake } from "../../helpers/mcp-stub-server";

const auth = vi.hoisted(() => ({
  context: null as AuthContext | null,
  denied: false,
}));

vi.mock("@/lib/auth/dal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/dal")>();
  return {
    ...actual,
    requireAuthWithWorkspaceHeader: vi.fn(async () => {
      if (auth.denied) throw new actual.WorkspaceAccessDeniedError();
      return auth.context!;
    }),
  };
});

// The MCP servers API: auth, the 400 and 409 shapes, the response never
// carrying the token, and the Activity rows carrying a label only.

const PREFIX = `mcp-api-${randomUUID()}`;
const MARKER = `route-marker-${randomUUID()}`;
let operator: Operator;
let workspaceId: string;
let fake: Fake;

function call(path: string, method: string, body?: unknown) {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Inspoter-Workspace": workspaceId,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function activities() {
  // recordActivity is fire-and-forget: wait for the row to land.
  await vi.waitFor(async () => {
    expect(await db.activity.count({ where: { workspaceId } })).toBeGreaterThan(
      0,
    );
  });
  return db.activity.findMany({
    where: { workspaceId },
    orderBy: { createdAt: "asc" },
  });
}

beforeAll(async () => {
  fake = await startFake();
  operator = await db.operator.create({
    data: { username: `${PREFIX}-operator` },
  });
  const workspace = await db.workspace.create({
    data: {
      name: PREFIX,
      slug: PREFIX,
      members: { create: { operatorId: operator.id, role: "OWNER" } },
    },
  });
  workspaceId = workspace.id;
});

beforeEach(async () => {
  auth.denied = false;
  auth.context = {
    workspace: await db.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
    }),
    operator,
  };
  await db.mcpServerConnection.deleteMany({ where: { workspaceId } });
  await db.activity.deleteMany({ where: { workspaceId } });
});

afterAll(async () => {
  await fake.close();
  await db.workspace.deleteMany({ where: { id: workspaceId } });
  await db.operator.deleteMany({ where: { id: operator.id } });
});

describe("/api/mcp-servers", () => {
  it("answers 403 when the workspace is not the caller's", async () => {
    auth.denied = true;
    const { GET, POST } = await import("@/app/api/mcp-servers/route");
    const { GET: getOne } = await import("@/app/api/mcp-servers/[id]/route");
    const { POST: refresh } =
      await import("@/app/api/mcp-servers/[id]/refresh/route");
    const { PUT } = await import("@/app/api/mcp-servers/[id]/tools/route");

    const responses = [
      await GET(call("/api/mcp-servers", "GET")),
      await POST(call("/api/mcp-servers", "POST", {})),
      await getOne(call("/api/mcp-servers/x", "GET"), ctx("x")),
      await refresh(call("/api/mcp-servers/x/refresh", "POST"), ctx("x")),
      await PUT(
        call("/api/mcp-servers/x/tools", "PUT", { tools: [] }),
        ctx("x"),
      ),
    ];
    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({
        error: "WORKSPACE_ACCESS_DENIED",
      });
    }
    expect(await db.mcpServerConnection.count({ where: { workspaceId } })).toBe(
      0,
    );
  });

  it("answers 400 with the issue list for invalid input", async () => {
    const { POST } = await import("@/app/api/mcp-servers/route");
    const response = await POST(
      call("/api/mcp-servers", "POST", {
        label: "",
        prefix: "Bad",
        url: "https://u:p@host/mcp",
        token: "a\nb",
        headerName: "Content-Type",
      }),
    );
    expect(response.status).toBe(400);
    const { error } = (await response.json()) as {
      error: { path: string[]; message: string }[];
    };
    expect(error.map((issue) => issue.path[0]).sort()).toEqual([
      "headerName",
      "label",
      "prefix",
      "token",
      "url",
    ]);
    for (const issue of error) expect(typeof issue.message).toBe("string");
  });

  it("creates, checks, enables and journals without leaking the token", async () => {
    const { GET, POST } = await import("@/app/api/mcp-servers/route");
    const {
      GET: getOne,
      PATCH,
      DELETE,
    } = await import("@/app/api/mcp-servers/[id]/route");
    const { POST: refresh } =
      await import("@/app/api/mcp-servers/[id]/refresh/route");
    const { PUT } = await import("@/app/api/mcp-servers/[id]/tools/route");

    const created = await POST(
      call("/api/mcp-servers", "POST", {
        label: "Stub",
        prefix: "stub",
        url: fake.url,
        token: MARKER,
      }),
    );
    expect(created.status).toBe(201);
    const server = (await created.clone().json()) as { id: string };

    const duplicate = await POST(
      call("/api/mcp-servers", "POST", {
        label: "Again",
        prefix: "stub",
        url: fake.url,
        token: MARKER,
      }),
    );
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toEqual({ error: "MCP_PREFIX_CONFLICT" });

    // The marker is not the stub's token, so the check fails, as a 200.
    const failed = await refresh(
      call(`/api/mcp-servers/${server.id}/refresh`, "POST"),
      ctx(server.id),
    );
    expect(failed.status).toBe(200);
    expect(await failed.json()).toEqual({
      ok: false,
      code: "MCP_AUTH_FAILED",
    });

    const rotated = await PATCH(
      call(`/api/mcp-servers/${server.id}`, "PATCH", { token: TOKEN }),
      ctx(server.id),
    );
    expect(rotated.status).toBe(200);
    const ok = await refresh(
      call(`/api/mcp-servers/${server.id}/refresh`, "POST"),
      ctx(server.id),
    );
    const checked = (await ok.json()) as {
      ok: boolean;
      server: { tools: { name: string; schemaHash: string }[] };
    };
    expect(checked.ok).toBe(true);
    const echo = checked.server.tools.find((tool) => tool.name === "echo")!;

    const stale = await PUT(
      call(`/api/mcp-servers/${server.id}/tools`, "PUT", {
        tools: [{ name: "echo", access: "READ", schemaHash: "stale" }],
      }),
      ctx(server.id),
    );
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: "MCP_TOOL_CHANGED" });

    const unknown = await PUT(
      call(`/api/mcp-servers/${server.id}/tools`, "PUT", {
        tools: [{ name: "nope", access: "READ", schemaHash: "x" }],
      }),
      ctx(server.id),
    );
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toMatchObject({
      error: "MCP_TOOL_UNKNOWN",
      unknownTools: ["nope"],
    });

    const enabled = await PUT(
      call(`/api/mcp-servers/${server.id}/tools`, "PUT", {
        tools: [{ name: "echo", access: "READ", schemaHash: echo.schemaHash }],
      }),
      ctx(server.id),
    );
    expect(enabled.status).toBe(200);
    expect(await enabled.json()).toMatchObject({ enabledCount: 1 });

    const moved = await PATCH(
      call(`/api/mcp-servers/${server.id}`, "PATCH", {
        url: "http://127.0.0.1:9/mcp",
      }),
      ctx(server.id),
    );
    expect(moved.status).toBe(409);
    expect(await moved.json()).toEqual({ error: "MCP_TOKEN_REQUIRED" });

    const missing = await getOne(
      call("/api/mcp-servers/nope", "GET"),
      ctx("nope"),
    );
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "MCP_SERVER_NOT_FOUND" });

    const bodies = [
      await (await GET(call("/api/mcp-servers", "GET"))).text(),
      await (
        await getOne(
          call(`/api/mcp-servers/${server.id}`, "GET"),
          ctx(server.id),
        )
      ).text(),
      await created.text(),
    ].join("\n");
    expect(bodies).not.toContain(MARKER);
    expect(bodies).not.toContain(TOKEN);

    const removed = await DELETE(
      call(`/api/mcp-servers/${server.id}`, "DELETE"),
      ctx(server.id),
    );
    expect(removed.status).toBe(204);

    // create, update (rotation), update (allowlist), delete — refresh and the
    // rejected calls leave nothing.
    await vi.waitFor(async () => {
      expect(await db.activity.count({ where: { workspaceId } })).toBe(4);
    });
    const rows = await activities();
    expect(rows.map((row) => row.action)).toEqual([
      "create",
      "update",
      "update",
      "delete",
    ]);
    for (const row of rows) {
      expect(row.entityType).toBe("mcp_server");
      const text = JSON.stringify(row);
      expect(text).not.toContain(MARKER);
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain("127.0.0.1");
    }
    expect(rows[0].entityLabel).toBe("Stub");
  });
});
