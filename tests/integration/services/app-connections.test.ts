import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Workspace } from "@/generated/prisma/client";
import { decrypt } from "@/lib/crypto/credentials";
process.env.CREDENTIAL_ENCRYPTION_KEY ??=
  "7d65bff94a983c4052b8fce4bbc9ed8a50c4c014fca6c22121a2662d9e9a2bea";

import * as appConnections from "@/lib/services/app-connections";
import * as backupService from "@/lib/services/backup";
import * as dashboardsService from "@/lib/services/dashboards";
import * as workspacesService from "@/lib/services/workspaces";

// App connections against the real test DB: the workspace boundary (every read
// and write is scoped by workspaceId, a foreign id looks like a deleted one),
// secrets never leaving the service, and the backup round trip with the widget
// config remapped to the restored connection's new id. The mocked-db unit tests
// (tests/unit/services/app-connections.test.ts) cover validation; this covers
// what only a database can prove.

const RUN_ID = randomUUID();
const PASSPHRASE = "correct-horse-battery";
const API_KEY = `key-${RUN_ID}`;

let operatorId: string;
let wsA: Workspace;
let wsB: Workspace;
const workspaceIds: string[] = [];

async function workspace(name: string): Promise<Workspace> {
  const ws = await workspacesService.createWorkspace(operatorId, {
    name: `AppConn ${name} ${RUN_ID}`,
  });
  workspaceIds.push(ws.id);
  return ws;
}

beforeAll(async () => {
  const op = await db.operator.create({
    data: { username: `ac-owner-${RUN_ID}`, passwordHash: "x" },
  });
  operatorId = op.id;
  wsA = await workspace("A");
  wsB = await workspace("B");
});

afterAll(async () => {
  for (const id of workspaceIds) {
    await db.workspace.delete({ where: { id } }).catch(() => {});
  }
  await db.operator.delete({ where: { id: operatorId } }).catch(() => {});
});

const radarr = {
  app: "RADARR" as const,
  label: "Movies",
  baseUrl: "http://nas.lan:7878",
  apiKey: API_KEY,
  allowInsecureTls: false,
};

describe("app connections: workspace isolation", () => {
  let idA: string;

  beforeAll(async () => {
    idA = (await appConnections.create(wsA.id, radarr)).id;
  });

  it("stores the secret encrypted and exposes only a masked hint", async () => {
    const row = await db.appConnection.findUniqueOrThrow({
      where: { id: idA },
    });
    expect(row.encryptedData).not.toContain(API_KEY);
    expect(decrypt(row)).toMatchObject({
      type: "APP_CONNECTION",
      apiKey: API_KEY,
    });

    const list = await appConnections.list(wsA.id);
    expect(list).toHaveLength(1);
    expect(list[0].maskedHint).toBe(`****${API_KEY.slice(-4)}`);
    expect(JSON.stringify(list)).not.toContain(API_KEY);
  });

  it("never lists or resolves another workspace's connections", async () => {
    expect(await appConnections.list(wsB.id)).toEqual([]);
    expect(await appConnections.listOptions(wsB.id)).toEqual([]);
    expect(await appConnections.getResolved(wsB.id, idA)).toBeNull();
    expect(await appConnections.getResolved(wsA.id, idA)).toMatchObject({
      secret: { apiKey: API_KEY },
    });
  });

  it("cannot be edited, tested or deleted from another workspace", async () => {
    const notFound = appConnections.AppConnectionNotFoundError;
    await expect(
      appConnections.update(wsB.id, idA, { label: "hijacked" }),
    ).rejects.toBeInstanceOf(notFound);
    await expect(appConnections.test(wsB.id, idA)).rejects.toBeInstanceOf(
      notFound,
    );
    await expect(appConnections.remove(wsB.id, idA)).rejects.toBeInstanceOf(
      notFound,
    );
    const row = await db.appConnection.findUniqueOrThrow({
      where: { id: idA },
    });
    expect(row.label).toBe("Movies");
  });

  it("is deleted with its workspace", async () => {
    const ws = await workspace("cascade");
    const { id } = await appConnections.create(ws.id, radarr);
    await db.workspace.delete({ where: { id: ws.id } });
    expect(await db.appConnection.findUnique({ where: { id } })).toBeNull();
  });
});

describe("app connections: backup and restore", () => {
  it("round-trips decrypted, re-encrypts, and repoints widget configs at the new ids", async () => {
    const source = await workspace("backup-source");
    const target = await workspace("backup-target");
    const connection = await appConnections.create(source.id, {
      ...radarr,
      label: "Backed up",
      publicUrl: "https://movies.example.com",
      allowInsecureTls: true,
    });
    const dashboard = await dashboardsService.create(source.id, {
      name: "Media",
    });
    await dashboardsService.addWidget(dashboard.id, source.id, {
      kind: "RADARR",
      config: { connectionId: connection.id },
    });

    const { buffer } = await backupService.exportWorkspace(source.id, {
      passphrase: PASSPHRASE,
      sections: ["dashboards", "providers"],
    });
    const summary = await backupService.importWorkspace(target.id, {
      mode: "replace",
      passphrase: PASSPHRASE,
      file: buffer,
    });

    expect(summary.imported.appConnections).toBe(1);
    const restored = await db.appConnection.findFirstOrThrow({
      where: { workspaceId: target.id },
    });
    expect(restored.id).not.toBe(connection.id);
    expect(restored).toMatchObject({
      app: "RADARR",
      label: "Backed up",
      baseUrl: "http://nas.lan:7878",
      publicUrl: "https://movies.example.com",
      allowInsecureTls: true,
    });
    expect(decrypt(restored)).toMatchObject({
      type: "APP_CONNECTION",
      apiKey: API_KEY,
    });

    const widget = await db.dashboardWidget.findFirstOrThrow({
      where: { workspaceId: target.id, kind: "RADARR" },
    });
    expect(widget.config).toMatchObject({ connectionId: restored.id });
    // The restored widget resolves against the restored connection.
    expect(
      await appConnections.getResolved(target.id, restored.id),
    ).toMatchObject({ secret: { apiKey: API_KEY } });
  });

  it("replace removes connections the archive does not contain", async () => {
    const source = await workspace("replace-source");
    const target = await workspace("replace-target");
    await appConnections.create(source.id, { ...radarr, label: "Keep" });
    await appConnections.create(target.id, { ...radarr, label: "Stale" });

    const { buffer } = await backupService.exportWorkspace(source.id, {
      passphrase: PASSPHRASE,
      sections: ["providers"],
    });
    await backupService.importWorkspace(target.id, {
      mode: "replace",
      passphrase: PASSPHRASE,
      file: buffer,
    });

    const labels = (await appConnections.list(target.id)).map((c) => c.label);
    expect(labels).toEqual(["Keep"]);
  });
});

describe("app connections: assistant access", () => {
  const seerr = {
    app: "SEERR" as const,
    label: "Requests",
    baseUrl: "http://nas.lan:5055",
    apiKey: API_KEY,
    allowInsecureTls: false,
  };

  it("defaults to NONE", async () => {
    const ws = await workspace("access-default");
    const created = await appConnections.create(ws.id, radarr);
    expect(created.agentAccess).toBe("NONE");
    expect((await appConnections.list(ws.id))[0].agentAccess).toBe("NONE");
  });

  it("accepts a level within the app's ceiling", async () => {
    const ws = await workspace("access-ok");
    const created = await appConnections.create(ws.id, {
      ...seerr,
      agentAccess: "WRITE",
    });
    expect(created.agentAccess).toBe("WRITE");
    const read = await appConnections.create(ws.id, {
      ...radarr,
      label: "Read only",
      agentAccess: "READ",
    });
    expect(read.agentAccess).toBe("READ");
  });

  it("rejects a level above the ceiling on create", async () => {
    const ws = await workspace("access-create-rejected");
    await expect(
      appConnections.create(ws.id, { ...radarr, agentAccess: "WRITE" }),
    ).rejects.toBeInstanceOf(appConnections.AppConnectionAccessError);
    await expect(
      appConnections.create(ws.id, {
        app: "ADGUARD",
        label: "DNS",
        baseUrl: "http://nas.lan:3000",
        allowInsecureTls: false,
        agentAccess: "READ",
      }),
    ).rejects.toBeInstanceOf(appConnections.AppConnectionAccessError);
    expect(await appConnections.list(ws.id)).toEqual([]);
  });

  it("updates the level, rejects one above the ceiling, and keeps it when the field is absent", async () => {
    const ws = await workspace("access-update");
    const { id } = await appConnections.create(ws.id, {
      ...radarr,
      agentAccess: "READ",
    });

    await expect(
      appConnections.update(ws.id, id, { agentAccess: "WRITE" }),
    ).rejects.toBeInstanceOf(appConnections.AppConnectionAccessError);

    const renamed = await appConnections.update(ws.id, id, { label: "Films" });
    expect(renamed.agentAccess).toBe("READ");

    const closed = await appConnections.update(ws.id, id, {
      agentAccess: "NONE",
    });
    expect(closed.agentAccess).toBe("NONE");
    expect(
      (await db.appConnection.findUniqueOrThrow({ where: { id } })).agentAccess,
    ).toBe("NONE");
  });
});

describe("app connections: moving to another host", () => {
  const NEW_KEY = `new-${RUN_ID}`;

  async function stored(id: string) {
    return db.appConnection.findUniqueOrThrow({ where: { id } });
  }

  it("refuses an origin change that leaves the stored key out, and writes nothing", async () => {
    const { id } = await appConnections.create(wsA.id, radarr);
    const before = await stored(id);

    const attempt = appConnections.update(wsA.id, id, {
      baseUrl: "http://evil.example:7878",
    });
    await expect(attempt).rejects.toBeInstanceOf(
      appConnections.AppConnectionSecretReentryError,
    );
    await expect(attempt).rejects.toMatchObject({ field: "apiKey" });

    const after = await stored(id);
    expect(after.baseUrl).toBe(before.baseUrl);
    expect(after.encryptedData).toBe(before.encryptedData);
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
  });

  it("treats a port change as another origin", async () => {
    const { id } = await appConnections.create(wsA.id, radarr);
    await expect(
      appConnections.update(wsA.id, id, { baseUrl: "http://nas.lan:9999" }),
    ).rejects.toMatchObject({ field: "apiKey" });
  });

  it("accepts an origin change that supplies a new key", async () => {
    const { id } = await appConnections.create(wsA.id, radarr);
    await appConnections.update(wsA.id, id, {
      baseUrl: "http://other.lan:7878",
      apiKey: NEW_KEY,
    });
    expect(await appConnections.getResolved(wsA.id, id)).toMatchObject({
      baseUrl: "http://other.lan:7878",
      secret: { apiKey: NEW_KEY },
    });
  });

  it("keeps the stored key on a same-origin path change", async () => {
    const { id } = await appConnections.create(wsA.id, radarr);
    await appConnections.update(wsA.id, id, {
      baseUrl: "http://nas.lan:7878/radarr",
    });
    expect(await appConnections.getResolved(wsA.id, id)).toMatchObject({
      baseUrl: "http://nas.lan:7878/radarr",
      secret: { apiKey: API_KEY },
    });
  });

  it("also requires a stored proxy credential to come again", async () => {
    const { id } = await appConnections.create(wsA.id, {
      ...radarr,
      proxyUsername: "svc",
      proxyPassword: `proxy-${RUN_ID}`,
    });
    const moved = {
      baseUrl: "http://other.lan:7878",
      apiKey: NEW_KEY,
    };
    await expect(
      appConnections.update(wsA.id, id, moved),
    ).rejects.toMatchObject({ field: "proxyPassword" });

    await appConnections.update(wsA.id, id, {
      ...moved,
      proxyPassword: `proxy2-${RUN_ID}`,
    });
    expect(await appConnections.getResolved(wsA.id, id)).toMatchObject({
      secret: {
        apiKey: NEW_KEY,
        proxyUsername: "svc",
        proxyPassword: `proxy2-${RUN_ID}`,
      },
    });
  });

  it("keeps the stored username when only the password comes again", async () => {
    const { id } = await appConnections.create(wsA.id, {
      app: "QBITTORRENT",
      label: "Torrents",
      baseUrl: "http://nas.lan:8080",
      username: "admin",
      password: `pw-${RUN_ID}`,
      allowInsecureTls: false,
    });
    await expect(
      appConnections.update(wsA.id, id, { baseUrl: "http://other.lan:8080" }),
    ).rejects.toMatchObject({ field: "password" });

    await appConnections.update(wsA.id, id, {
      baseUrl: "http://other.lan:8080",
      password: `pw2-${RUN_ID}`,
    });
    expect(await appConnections.getResolved(wsA.id, id)).toMatchObject({
      baseUrl: "http://other.lan:8080",
      secret: { username: "admin", password: `pw2-${RUN_ID}` },
    });
  });
});
