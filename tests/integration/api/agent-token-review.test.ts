import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Operator, Workspace } from "@/generated/prisma/client";
import { db } from "@/lib/db";

// FR-AGT-007 / AC-AGT-019: "Mark reviewed" and the acknowledgements, through
// the real session auth (no mock of @/lib/auth/dal). A bearer token is not a
// session: it must neither clear the flag nor acknowledge anything.
const request = vi.hoisted(() => ({
  sessionId: undefined as string | undefined,
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "session" && request.sessionId
        ? { name, value: request.sessionId }
        : undefined,
  }),
}));

vi.mock("next-intl/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl/server")>();
  return { ...actual, getLocale: async () => "en" };
});

const PREFIX = `agent-token-review-${randomUUID()}`;
const EDIT_AT = new Date("2026-12-14T09:00:00.000Z");
const STALE_AT = new Date("2026-12-14T08:00:00.000Z");

let operator: Operator;
let workspace: Workspace;
let sessionId: string;
let agentId: string;
let bearer: string;

function req(
  path: string,
  method: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-inspoter-workspace": workspace.id,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

const ctx = () => ({ params: Promise.resolve({ id: agentId }) });

async function review(body: unknown, headers: Record<string, string> = {}) {
  const { POST } = await import("@/app/api/agents/[id]/token-review/route");
  return POST(
    req(`/api/agents/${agentId}/token-review`, "POST", body, headers),
    ctx(),
  );
}

async function patch(body: unknown) {
  const { PATCH } = await import("@/app/api/agents/[id]/route");
  return PATCH(req(`/api/agents/${agentId}`, "PATCH", body), ctx());
}

async function setFlag(pending: boolean) {
  await db.agent.update({
    where: { id: agentId },
    data: {
      tokenPromptEditAt: EDIT_AT,
      tokenPromptEditTokenId: "tok-1",
      tokenPromptEditPending: pending,
      scopes: ["logs:read"],
      isActive: true,
    },
  });
}

const stored = () => db.agent.findUniqueOrThrow({ where: { id: agentId } });

beforeAll(async () => {
  operator = await db.operator.create({
    data: { username: `${PREFIX}-operator` },
  });
  workspace = await db.workspace.create({
    data: {
      name: `${PREFIX}-ws`,
      slug: `${PREFIX}-ws`,
      members: { create: { operatorId: operator.id, role: "OWNER" } },
    },
  });
  sessionId = (
    await db.session.create({
      data: {
        id: randomUUID(),
        operatorId: operator.id,
        expiresAt: new Date(Date.now() + 60_000),
        activeWorkspaceId: workspace.id,
        activeWorkspaceOperatorId: operator.id,
      },
    })
  ).id;
  request.sessionId = sessionId;
  agentId = (
    await db.agent.create({
      data: {
        workspaceId: workspace.id,
        name: `${PREFIX} agent`,
        normalizedName: `${PREFIX} agent`,
        instructions: "Written by a token.",
        scopes: ["logs:read"],
      },
    })
  ).id;
  const { create } = await import("@/lib/services/webhookTokens");
  bearer = (await create(workspace.id, "bot", ["agents:read", "agents:write"]))
    .token;
});

afterAll(async () => {
  await db.session.deleteMany({ where: { operatorId: operator.id } });
  await db.workspace.deleteMany({ where: { id: workspace.id } });
  await db.operator.deleteMany({ where: { id: operator.id } });
});

describe("POST /api/agents/[id]/token-review", () => {
  it("does not accept a bearer token without a session, and the flag stays", async () => {
    await setFlag(true);
    request.sessionId = undefined;
    try {
      // The DAL sends a request without a session to /login (the proxy answers
      // 401 for /api/** before it ever gets here); nothing is written either way.
      await expect(
        review(
          { expectedTokenPromptEditAt: EDIT_AT.toISOString() },
          { authorization: `Bearer ${bearer}` },
        ),
      ).rejects.toThrow(/redirect to \/login/);
    } finally {
      request.sessionId = sessionId;
    }

    expect((await stored()).tokenPromptEditPending).toBe(true);
  });

  it("answers 400 for a missing or malformed date, and for extra keys", async () => {
    await setFlag(true);

    for (const body of [
      {},
      { expectedTokenPromptEditAt: "yesterday" },
      { expectedTokenPromptEditAt: EDIT_AT.toISOString(), extra: 1 },
    ]) {
      expect((await review(body)).status).toBe(400);
    }
    expect((await stored()).tokenPromptEditPending).toBe(true);
  });

  it("answers 409 for a stale date and leaves the flag", async () => {
    await setFlag(true);

    const response = await review({
      expectedTokenPromptEditAt: STALE_AT.toISOString(),
    });
    const body = (await response.json()) as { error: string };

    expect(response.status).toBe(409);
    expect(body.error).toBe("AGENT_TOKEN_EDIT_UNREVIEWED");
    expect((await stored()).tokenPromptEditPending).toBe(true);
  });

  it("clears the flag for the right date and journals reviewedTokenEdit", async () => {
    await setFlag(true);
    await db.activity.deleteMany({ where: { workspaceId: workspace.id } });

    const response = await review({
      expectedTokenPromptEditAt: EDIT_AT.toISOString(),
    });
    const body = (await response.json()) as {
      tokenPromptEdit: { pending: boolean; at: string; tokenId: string };
    };

    expect(response.status).toBe(200);
    expect(body.tokenPromptEdit).toEqual({
      pending: false,
      at: EDIT_AT.toISOString(),
      tokenId: "tok-1",
    });
    expect((await stored()).tokenPromptEditPending).toBe(false);
    const entry = await vi.waitFor(async () => {
      const found = await db.activity.findFirst({
        where: { workspaceId: workspace.id, entityId: agentId },
      });
      expect(found).not.toBeNull();
      return found!;
    });
    expect(entry.operatorId).toBe(operator.id);
    expect(JSON.parse(entry.details!)).toEqual({
      via: "dashboard",
      reviewedTokenEdit: { tokenId: "tok-1", at: EDIT_AT.toISOString() },
    });
  });

  it("answers 409 once reviewed, and 404 for an unknown agent", async () => {
    await setFlag(false);

    expect(
      (await review({ expectedTokenPromptEditAt: EDIT_AT.toISOString() }))
        .status,
    ).toBe(409);

    const { POST } = await import("@/app/api/agents/[id]/token-review/route");
    const missing = await POST(
      req("/api/agents/nope/token-review", "POST", {
        expectedTokenPromptEditAt: EDIT_AT.toISOString(),
      }),
      { params: Promise.resolve({ id: "nope" }) },
    );
    expect(missing.status).toBe(404);
  });
});

describe("PATCH /api/agents/[id] with an unreviewed token edit", () => {
  it("answers 400 for an acknowledgement without a date", async () => {
    await setFlag(true);

    const response = await patch({
      acknowledgeTokenEdit: true,
      scopes: ["logs:read", "mail:read"],
    });

    expect(response.status).toBe(400);
  });

  it("answers 409 without the acknowledgement, 409 with a stale date, and 200 with the right one", async () => {
    await setFlag(true);
    const widened = ["logs:read", "mail:read"];

    const refused = await patch({ scopes: widened });
    const body = (await refused.json()) as { error: string };
    const stale = await patch({
      scopes: widened,
      acknowledgeTokenEdit: true,
      expectedTokenPromptEditAt: STALE_AT.toISOString(),
    });
    expect((await stored()).scopes).toEqual(["logs:read"]);

    const accepted = await patch({
      scopes: widened,
      acknowledgeTokenEdit: true,
      expectedTokenPromptEditAt: EDIT_AT.toISOString(),
    });
    const saved = (await accepted.json()) as Record<string, unknown>;

    expect(refused.status).toBe(409);
    expect(body.error).toBe("AGENT_TOKEN_EDIT_UNREVIEWED");
    expect(stale.status).toBe(409);
    expect(accepted.status).toBe(200);
    expect(saved.scopes).toEqual(widened);
    expect(saved).not.toHaveProperty("changedFields");
    expect(saved).toHaveProperty("tokenPromptEdit");
  });

  it("journals the fields that changed, not the ones the dialog sent", async () => {
    await setFlag(true);
    await db.activity.deleteMany({ where: { workspaceId: workspace.id } });
    const agent = await stored();

    const response = await patch({
      name: agent.name,
      description: "",
      instructions: agent.instructions,
      maxSteps: 11,
      maxTokens: agent.maxTokens,
      timeoutSeconds: agent.timeoutSeconds,
      reportOnCompletion: agent.reportOnCompletion,
      isActive: agent.isActive,
    });

    expect(response.status).toBe(200);
    const entry = await vi.waitFor(async () => {
      const found = await db.activity.findFirst({
        where: { workspaceId: workspace.id, entityId: agentId },
      });
      expect(found).not.toBeNull();
      return found!;
    });
    expect(JSON.parse(entry.details!)).toEqual({
      via: "dashboard",
      fields: ["maxSteps"],
    });
    expect((await stored()).tokenPromptEditPending).toBe(true);
  });

  it("answers 409 for creating an active schedule and 201 for an inactive one", async () => {
    await setFlag(true);
    const { POST } = await import("@/app/api/agents/[id]/schedules/route");
    const schedule = {
      name: "Hourly",
      kind: "INTERVAL",
      intervalSeconds: 3600,
      timeZone: "UTC",
    };

    const active = await POST(
      req(`/api/agents/${agentId}/schedules`, "POST", schedule),
      ctx(),
    );
    const paused = await POST(
      req(`/api/agents/${agentId}/schedules`, "POST", {
        ...schedule,
        isActive: false,
      }),
      ctx(),
    );
    const acknowledged = await POST(
      req(`/api/agents/${agentId}/schedules`, "POST", {
        ...schedule,
        acknowledgeTokenEdit: true,
        expectedTokenPromptEditAt: EDIT_AT.toISOString(),
      }),
      ctx(),
    );

    expect(active.status).toBe(409);
    expect(paused.status).toBe(201);
    expect(acknowledged.status).toBe(201);
  });
});
