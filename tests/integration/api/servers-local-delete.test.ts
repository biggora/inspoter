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
import { requireAuthWithWorkspaceHeader } from "@/lib/auth/dal";
import type { AuthContext } from "@/lib/auth/dal";
import type { Operator } from "@/generated/prisma/client";
import { db } from "@/lib/db";

// Contract of DELETE /api/servers/local/[id]: an agent-only server of the
// caller's workspace goes away (and is logged); everything else is refused
// and left untouched.

const auth = vi.hoisted(() => ({
  context: null as AuthContext | null,
}));

vi.mock("@/lib/auth/dal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/dal")>();
  return {
    ...actual,
    requireAuthWithWorkspaceHeader: vi.fn(async () => auth.context!),
  };
});

vi.mock("@/lib/providers/servers", () => ({
  getServerProvidersForWorkspace: async () => [],
}));

const PREFIX = `sld-api-${randomUUID()}`;
let operator: Operator;
let workspaceId: string;
let otherWorkspaceId: string;

function request(id: string) {
  return new NextRequest(`http://localhost/api/servers/local/${id}`, {
    method: "DELETE",
    headers: { "X-Inspoter-Workspace": workspaceId },
  });
}

async function deleteServer(id: string) {
  const { DELETE } = await import("@/app/api/servers/local/[id]/route");
  return DELETE(request(id), { params: Promise.resolve({ id }) });
}

async function createAgentServer(targetWorkspaceId: string, name: string) {
  return db.localServer.create({
    data: {
      workspaceId: targetWorkspaceId,
      origin: "AGENT",
      displayName: name,
    },
  });
}

async function serverExists(id: string) {
  return (await db.localServer.count({ where: { id } })) === 1;
}

beforeAll(async () => {
  operator = await db.operator.create({
    data: { username: `${PREFIX}-operator` },
  });
  const [main, other] = await Promise.all([
    db.workspace.create({
      data: {
        name: `${PREFIX}-main`,
        slug: `${PREFIX}-main`,
        members: { create: { operatorId: operator.id, role: "OWNER" } },
      },
    }),
    db.workspace.create({
      data: { name: `${PREFIX}-other`, slug: `${PREFIX}-other` },
    }),
  ]);
  workspaceId = main.id;
  otherWorkspaceId = other.id;
});

beforeEach(async () => {
  const workspace = await db.workspace.findUniqueOrThrow({
    where: { id: workspaceId },
  });
  auth.context = { workspace, operator };
});

afterAll(async () => {
  // A provider server restricts deletion of its credential, so it goes first.
  await db.localServer.deleteMany({
    where: { workspaceId: { in: [workspaceId, otherWorkspaceId] } },
  });
  await db.workspace.deleteMany({
    where: { id: { in: [workspaceId, otherWorkspaceId] } },
  });
  await db.operator.deleteMany({ where: { id: operator.id } });
});

describe("DELETE /api/servers/local/[id]", () => {
  it("204s for an agent-only server, removes it and records the activity", async () => {
    const server = await createAgentServer(workspaceId, `${PREFIX}-doomed`);

    const response = await deleteServer(server.id);

    expect(response.status).toBe(204);
    expect(await serverExists(server.id)).toBe(false);
    // recordActivity is fire-and-forget, so the row lands after the response.
    await vi.waitFor(async () => {
      expect(
        await db.activity.findFirst({
          where: { workspaceId, entityId: server.id },
        }),
      ).toMatchObject({
        action: "delete",
        entityType: "server",
        entityLabel: `${PREFIX}-doomed`,
        operatorId: operator.id,
      });
    });
  });

  it("404s for another workspace's server and keeps it", async () => {
    const foreign = await createAgentServer(otherWorkspaceId, "foreign");

    const response = await deleteServer(foreign.id);

    expect(response.status).toBe(404);
    expect(await serverExists(foreign.id)).toBe(true);
  });

  it("404s for an unknown id", async () => {
    const response = await deleteServer("does-not-exist");

    expect(response.status).toBe(404);
  });

  it("409s with SERVER_NOT_AGENT_ONLY for a provider server and keeps it", async () => {
    const credential = await db.providerCredential.create({
      data: {
        workspaceId,
        provider: "HETZNER_CLOUD",
        label: `${PREFIX}-credential`,
        encryptedData: "x",
        iv: "x",
        authTag: "x",
        maskedHint: "x",
      },
    });
    const server = await db.localServer.create({
      data: {
        workspaceId,
        origin: "PROVIDER",
        displayName: `${PREFIX}-provider`,
        providerCredentialId: credential.id,
        providerCredentialWorkspaceId: workspaceId,
        providerRemoteId: "srv-1",
      },
    });

    const response = await deleteServer(server.id);

    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("SERVER_NOT_AGENT_ONLY");
    expect(await serverExists(server.id)).toBe(true);
  });

  it("does not delete anything when there is no session", async () => {
    const server = await createAgentServer(workspaceId, `${PREFIX}-guarded`);
    // Without a session the DAL calls redirect("/login"), which throws this
    // marker error; toErrorResponse does not map it, so it propagates.
    const redirectError = Object.assign(new Error("NEXT_REDIRECT"), {
      digest: "NEXT_REDIRECT;replace;/login;307;",
    });
    vi.mocked(requireAuthWithWorkspaceHeader).mockRejectedValueOnce(
      redirectError,
    );

    await expect(deleteServer(server.id)).rejects.toBe(redirectError);
    expect(await serverExists(server.id)).toBe(true);
  });
});
