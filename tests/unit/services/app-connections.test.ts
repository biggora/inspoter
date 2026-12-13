import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.CREDENTIAL_ENCRYPTION_KEY ??=
  "7d65bff94a983c4052b8fce4bbc9ed8a50c4c014fca6c22121a2662d9e9a2bea";

// An in-memory stand-in for the three Prisma calls the service makes, so the
// validation and secret handling are tested without a database. Workspace
// isolation against a real database is in tests/integration/services.
interface Row {
  id: string;
  workspaceId: string;
  app: "RADARR" | "QBITTORRENT";
  label: string;
  baseUrl: string;
  encryptedData: string;
  iv: string;
  authTag: string;
  maskedHint: string;
  allowInsecureTls: boolean;
  isValid: boolean | null;
  lastCheckedAt: Date | null;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const { rows, appConnection, probe, state } = vi.hoisted(() => {
  const rows = new Map<string, Row>();
  const state = { seq: 0, failNextUpdateMany: false };

  const appConnection = {
    findFirst: vi.fn(
      async ({ where }: { where: { id: string; workspaceId: string } }) => {
        const row = rows.get(where.id);
        return row && row.workspaceId === where.workspaceId ? row : null;
      },
    ),
    findMany: vi.fn(async ({ where }: { where: { workspaceId: string } }) =>
      [...rows.values()].filter((r) => r.workspaceId === where.workspaceId),
    ),
    create: vi.fn(async ({ data }: { data: Partial<Row> }) => {
      const row = {
        id: `c${++state.seq}`,
        isValid: null,
        lastCheckedAt: null,
        lastError: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...data,
      } as Row;
      rows.set(row.id, row);
      return row;
    }),
    update: vi.fn(
      async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<Row>;
      }) => {
        const row = { ...rows.get(where.id)!, ...data, updatedAt: new Date() };
        rows.set(row.id, row);
        return row;
      },
    ),
    updateMany: vi.fn(
      async ({
        where,
        data,
      }: {
        where: { id: string; workspaceId: string; updatedAt: Date };
        data: Partial<Row>;
      }) => {
        const row = rows.get(where.id);
        if (
          state.failNextUpdateMany ||
          !row ||
          row.workspaceId !== where.workspaceId ||
          row.updatedAt.getTime() !== where.updatedAt.getTime()
        ) {
          state.failNextUpdateMany = false;
          return { count: 0 };
        }
        rows.set(row.id, {
          ...row,
          ...data,
          updatedAt: new Date(row.updatedAt.getTime() + 1),
        });
        return { count: 1 };
      },
    ),
    deleteMany: vi.fn(
      async ({ where }: { where: { id: string; workspaceId: string } }) => {
        const row = rows.get(where.id);
        if (!row || row.workspaceId !== where.workspaceId) return { count: 0 };
        rows.delete(where.id);
        return { count: 1 };
      },
    ),
  };

  const probe = vi.fn();
  return { rows, appConnection, probe, state };
});

vi.mock("@/lib/db", () => ({ db: { appConnection } }));
vi.mock("@/lib/dashboards/integrations/registry", () => ({
  INTEGRATION_MODULES: new Proxy({}, { get: () => ({ probe }) }),
}));

import { decrypt } from "@/lib/crypto/credentials";
import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import * as service from "@/lib/services/app-connections";

const input = {
  app: "RADARR" as const,
  label: "Movies",
  baseUrl: "http://nas.lan:7878",
  apiKey: "abcdef123456",
  allowInsecureTls: false,
};

describe("app-connections service", () => {
  beforeEach(() => {
    rows.clear();
    state.seq = 0;
    vi.clearAllMocks();
    probe.mockReset();
    probe.mockResolvedValue({ version: "1", authVerified: true });
  });

  it("encrypts the secret and returns only a masked hint", async () => {
    const summary = await service.create("ws-1", input);

    const stored = rows.get(summary.id)!;
    expect(stored.encryptedData).not.toContain("abcdef123456");
    expect(decrypt(stored)).toMatchObject({
      type: "APP_CONNECTION",
      apiKey: "abcdef123456",
    });
    expect(summary.maskedHint).toBe("****3456");
    expect(JSON.stringify(summary)).not.toContain("abcdef123456");
  });

  it("stores the public address, and clears it with an empty string", async () => {
    const created = await service.create("ws-1", {
      ...input,
      publicUrl: "https://movies.example.com",
    });
    expect(created.publicUrl).toBe("https://movies.example.com");
    expect((await service.getResolved("ws-1", created.id))?.publicUrl).toBe(
      "https://movies.example.com",
    );

    const cleared = await service.update("ws-1", created.id, { publicUrl: "" });
    expect(cleared.publicUrl).toBeNull();
    expect((await service.create("ws-1", input)).publicUrl).toBeNull();
  });

  it("stores a proxy credential in the blob and reports only its kind", async () => {
    const created = await service.create("ws-1", {
      ...input,
      proxyUsername: "svc",
      proxyPassword: "proxy-pass",
    });
    expect(decrypt(rows.get(created.id)!)).toMatchObject({
      proxyUsername: "svc",
      proxyPassword: "proxy-pass",
    });
    expect(created).toMatchObject({ proxyAuth: "basic", proxyUsername: "svc" });
    expect(JSON.stringify(created)).not.toContain("proxy-pass");

    const bearer = await service.update("ws-1", created.id, {
      proxyUsername: "",
      proxyPassword: "",
      proxyToken: "tok-123",
    });
    expect(bearer.proxyAuth).toBe("bearer");

    const cleared = await service.update("ws-1", created.id, {
      proxyToken: "",
    });
    expect(cleared.proxyAuth).toBeNull();
    expect((await service.getResolved("ws-1", created.id))?.secret).toEqual({
      apiKey: "abcdef123456",
    });
  });

  it("refuses to add a proxy credential to an app that signs in with Authorization", async () => {
    rows.clear();
    const { id } = await service.create("ws-1", {
      app: "ADGUARD" as never,
      label: "DNS",
      baseUrl: "http://dns.lan",
      username: "u",
      password: "p",
      allowInsecureTls: false,
    });
    await expect(
      service.update("ws-1", id, { proxyToken: "tok" }),
    ).rejects.toMatchObject({ field: "proxyToken", reason: "conflict" });
  });

  it("refuses a half proxy credential on update", async () => {
    const { id } = await service.create("ws-1", input);
    await expect(
      service.update("ws-1", id, { proxyUsername: "svc" }),
    ).rejects.toMatchObject({ field: "proxyPassword" });
  });

  it("lists only the caller's workspace, with no secrets", async () => {
    await service.create("ws-1", input);
    await service.create("ws-2", { ...input, label: "Other" });

    const list = await service.list("ws-1");
    expect(list.map((c) => c.label)).toEqual(["Movies"]);
    expect(JSON.stringify(list)).not.toContain("abcdef123456");
    expect(await service.listOptions("ws-2")).toEqual([
      expect.objectContaining({ label: "Other" }),
    ]);
  });

  it("returns the decrypted connection only inside its own workspace", async () => {
    const { id } = await service.create("ws-1", input);

    expect(await service.getResolved("ws-2", id)).toBeNull();
    expect(await service.getResolved("ws-1", id)).toMatchObject({
      id,
      app: "RADARR",
      secret: { apiKey: "abcdef123456" },
    });
  });

  it("keeps the stored secret when an update leaves it out, and resets the test result", async () => {
    const { id } = await service.create("ws-1", input);
    await service.test("ws-1", id);

    const updated = await service.update("ws-1", id, {
      baseUrl: "http://nas.lan:7878/radarr",
    });

    expect(updated.isValid).toBeNull();
    expect(updated.lastCheckedAt).toBeNull();
    expect((await service.getResolved("ws-1", id))?.secret.apiKey).toBe(
      "abcdef123456",
    );
  });

  it("does not reset the test result for a rename", async () => {
    const { id } = await service.create("ws-1", input);
    await service.test("ws-1", id);

    const updated = await service.update("ws-1", id, { label: "Films" });

    expect(updated.label).toBe("Films");
    expect(updated.isValid).toBe(true);
  });

  it("replaces the secret and refreshes the hint", async () => {
    const { id } = await service.create("ws-1", input);
    const updated = await service.update("ws-1", id, { apiKey: "zzzz9999" });
    expect(updated.maskedHint).toBe("****9999");
  });

  it("refuses the write when the row moved since it was read", async () => {
    const { id } = await service.create("ws-1", input);
    state.failNextUpdateMany = true;
    await expect(
      service.update("ws-1", id, { label: "x" }),
    ).rejects.toBeInstanceOf(service.AppConnectionChangedError);
  });

  it("refuses to clear a secret the app requires", async () => {
    const { id } = await service.create("ws-1", input);
    await expect(
      service.update("ws-1", id, { apiKey: "" }),
    ).rejects.toBeInstanceOf(service.AppConnectionSecretError);
  });

  it("allows clearing credentials of an app that can run open", async () => {
    const { id } = await service.create("ws-1", {
      app: "QBITTORRENT",
      label: "Torrents",
      baseUrl: "http://nas.lan:8080",
      username: "admin",
      password: "pw",
      allowInsecureTls: false,
    });
    const updated = await service.update("ws-1", id, {
      username: "",
      password: "",
    });
    expect(updated.username).toBeNull();
    expect(updated.maskedHint).toBe("");
  });

  it("cannot update, test or delete another workspace's connection", async () => {
    const { id } = await service.create("ws-1", input);
    const notFound = service.AppConnectionNotFoundError;

    await expect(
      service.update("ws-2", id, { label: "x" }),
    ).rejects.toBeInstanceOf(notFound);
    await expect(service.test("ws-2", id)).rejects.toBeInstanceOf(notFound);
    await expect(service.remove("ws-2", id)).rejects.toBeInstanceOf(notFound);
    expect(rows.has(id)).toBe(true);
  });

  it("records a successful probe", async () => {
    const { id } = await service.create("ws-1", input);
    probe.mockResolvedValue({ version: "5.1.0", authVerified: true });

    const result = await service.test("ws-1", id);

    expect(result).toMatchObject({
      ok: true,
      errorCode: null,
      version: "5.1.0",
      authVerified: true,
    });
    expect(rows.get(id)).toMatchObject({ isValid: true, lastError: null });
    expect(rows.get(id)!.lastCheckedAt).toBeInstanceOf(Date);
  });

  it("records a failed probe as a result with its stable code, not an exception", async () => {
    const { id } = await service.create("ws-1", input);
    probe.mockRejectedValue(new IntegrationError("AUTH_FAILED"));

    const result = await service.test("ws-1", id);

    expect(result).toMatchObject({ ok: false, errorCode: "AUTH_FAILED" });
    expect(rows.get(id)).toMatchObject({
      isValid: false,
      lastError: "AUTH_FAILED",
    });
  });

  it("lets a bug in a probe surface instead of recording it as a failure", async () => {
    const { id } = await service.create("ws-1", input);
    probe.mockRejectedValue(new TypeError("bug"));
    await expect(service.test("ws-1", id)).rejects.toThrow(TypeError);
  });

  it("treats a blob it cannot decrypt as CREDENTIALS_UNAVAILABLE", async () => {
    const { id } = await service.create("ws-1", input);
    rows.get(id)!.authTag = "00".repeat(16);

    await expect(service.getResolved("ws-1", id)).rejects.toMatchObject({
      code: "CREDENTIALS_UNAVAILABLE",
    });
    // The list still renders the row.
    expect(await service.list("ws-1")).toHaveLength(1);
  });

  it("deletes inside the workspace", async () => {
    const { id } = await service.create("ws-1", input);
    await service.remove("ws-1", id);
    expect(rows.has(id)).toBe(false);
  });
});
