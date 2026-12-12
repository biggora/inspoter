import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import * as webhookTokensService from "@/lib/services/webhookTokens";
import * as serverMetricsService from "@/lib/services/serverMetrics";
import * as serversService from "@/lib/services/servers";
import { validateMetricsPayload } from "@/lib/validation/server-metrics";
import type { ParsedMetricsPayload } from "@/lib/validation/server-metrics";

// Metrics ingestion service (universal WebhookToken auth + claim-based
// server resolution, replacing the retired bound ServerAgentToken design).
// DB-integration tests mirroring servers.test.ts's setup style. No
// ProviderCredential rows are created for workspaceId here, so
// getServerProvidersForWorkspace() naturally returns [] and the
// matchOrEnroll() provider-discovery branch always resolves to
// "agent_only" -- exercising a live provider match would require network
// access and is out of scope.
process.env.CREDENTIAL_ENCRYPTION_KEY ??=
  "7d65bff94a983c4052b8fce4bbc9ed8a50c4c014fca6c22121a2662d9e9a2bea";

const NAME_PREFIX = `sm-${randomUUID()}`;
let workspaceId: string;

function buildRawPayload(overrides: {
  hostname?: string;
  ips?: string[];
  capturedAt?: string;
  cpuUsagePercent?: number;
  temperatureCelsius?: number;
}): unknown {
  return {
    schemaVersion: 1,
    agentVersion: "1.0.0",
    capturedAt: overrides.capturedAt ?? new Date().toISOString(),
    hostname: overrides.hostname ?? "test-host",
    ips: overrides.ips ?? ["8.8.8.8"],
    cpu: {
      usagePercent: overrides.cpuUsagePercent ?? 12.5,
      load1: 0.1,
      load5: 0.2,
      load15: 0.3,
    },
    memory: {
      totalBytes: 1000,
      availableBytes: 500,
      swapTotalBytes: 0,
      swapFreeBytes: 0,
    },
    filesystem: { mount: "/", totalBytes: 2000, availableBytes: 1000 },
    uptimeSeconds: 3600,
    // Absent key = old agent / host without a sensor.
    ...(overrides.temperatureCelsius === undefined
      ? {}
      : { temperature: { cpuCelsius: overrides.temperatureCelsius } }),
  };
}

function parsePayload(
  overrides: Parameters<typeof buildRawPayload>[0] = {},
): ParsedMetricsPayload {
  const result = validateMetricsPayload(buildRawPayload(overrides));
  if (!result.success) {
    throw new Error(`invalid test payload: ${result.error.message}`);
  }
  return result.data;
}

beforeAll(async () => {
  const workspace = await db.workspace.create({
    data: {
      name: "Test Workspace",
      slug: `test-${NAME_PREFIX}`,
      updatedAt: new Date(),
    },
  });
  workspaceId = workspace.id;
});

afterAll(async () => {
  if (workspaceId) {
    await db.workspace.delete({ where: { id: workspaceId } }).catch(() => {});
  }
});

describe("authenticateMetricsToken()", () => {
  it("accepts a valid universal (channelId: null) workspace token", async () => {
    const created = await webhookTokensService.create(
      workspaceId,
      `${NAME_PREFIX}-auth-ok`,
    );

    const context = await serverMetricsService.authenticateMetricsToken(
      created.token,
    );
    expect(context).toEqual({ tokenId: created.id, workspaceId });
  });

  it("rejects a revoked token", async () => {
    const created = await webhookTokensService.create(
      workspaceId,
      `${NAME_PREFIX}-auth-revoked`,
    );
    await webhookTokensService.revoke(created.id, workspaceId);

    const context = await serverMetricsService.authenticateMetricsToken(
      created.token,
    );
    expect(context).toBeNull();
  });

  it("rejects a channel-bound token", async () => {
    const category = await db.messageCategory.create({
      data: {
        workspaceId,
        name: `${NAME_PREFIX}-category`,
        normalizedName: randomUUID(),
      },
    });
    const channel = await db.channel.create({
      data: {
        workspaceId,
        messageCategoryId: category.id,
        messageCategoryWorkspaceId: workspaceId,
        normalizedName: randomUUID(),
        name: `${NAME_PREFIX}-channel`,
      },
    });
    const created = await webhookTokensService.createForChannel(
      channel.id,
      workspaceId,
      `${NAME_PREFIX}-auth-channel`,
    );
    const secret = created.url.split("/").at(-1)!;

    const context = await serverMetricsService.authenticateMetricsToken(secret);
    expect(context).toBeNull();
  });

  it("rejects an unknown secret", async () => {
    const context = await serverMetricsService.authenticateMetricsToken(
      `unknown-secret-${randomUUID()}`,
    );
    expect(context).toBeNull();
  });
});

describe("processMetricsIngestion()", () => {
  let ctx: serverMetricsService.MetricsTokenContext;

  beforeAll(async () => {
    const created = await webhookTokensService.create(
      workspaceId,
      `${NAME_PREFIX}-ingest`,
    );
    ctx = { tokenId: created.id, workspaceId };
  });

  it("resolves via the cheap claim-match path and upserts the snapshot on the claiming server", async () => {
    const claimIp = "8.8.8.8";
    const server = await db.localServer.create({
      data: {
        workspaceId,
        origin: "AGENT",
        displayName: "pre-claimed-server",
      },
    });
    await db.localServerAddress.create({
      data: {
        workspaceId,
        localServerId: server.id,
        address: claimIp,
        family: "IPV4",
        scope: "GLOBAL",
        source: "AGENT",
        matchKey: claimIp,
        isCurrent: true,
        isEnrollmentClaim: true,
      },
    });

    const payload = parsePayload({ hostname: "claim-host", ips: [claimIp] });
    const result = await serverMetricsService.processMetricsIngestion(
      ctx,
      payload,
    );

    expect(result).toEqual({
      status: 200,
      code: "SNAPSHOT_UPDATED",
      localServerId: server.id,
    });

    const snapshot = await db.serverMetricSnapshot.findUnique({
      where: { localServerId: server.id },
    });
    expect(snapshot).not.toBeNull();
    expect(snapshot?.hostname).toBe("claim-host");

    const refreshedServer = await db.localServer.findUniqueOrThrow({
      where: { id: server.id },
    });
    expect(refreshedServer.hostname).toBe("claim-host");
  });

  it("auto-enrolls a new AGENT-origin server when no claim matches and no provider credentials exist, then reuses it on the next ingest via the cheap path", async () => {
    const agentIp = "1.2.3.4";
    const firstPayload = parsePayload({
      hostname: "agent-only-host",
      ips: [agentIp],
      capturedAt: new Date(Date.now() - 60_000).toISOString(),
    });

    const created = await serverMetricsService.processMetricsIngestion(
      ctx,
      firstPayload,
    );
    expect(created).toMatchObject({ status: 201, code: "AGENT_ENROLLED" });

    const server = await db.localServer.findUniqueOrThrow({
      where: { id: created.localServerId },
    });
    expect(server.origin).toBe("AGENT");
    expect(server.hostname).toBe("agent-only-host");

    const address = await db.localServerAddress.findFirst({
      where: { workspaceId, localServerId: server.id, address: agentIp },
    });
    expect(address).toMatchObject({
      isEnrollmentClaim: true,
      matchKey: agentIp,
    });

    const secondPayload = parsePayload({
      hostname: "agent-only-host",
      ips: [agentIp],
      capturedAt: new Date().toISOString(),
      cpuUsagePercent: 42,
    });
    const second = await serverMetricsService.processMetricsIngestion(
      ctx,
      secondPayload,
    );
    expect(second).toEqual({
      status: 200,
      code: "SNAPSHOT_UPDATED",
      localServerId: server.id,
    });

    const totalServersForHost = await db.localServer.count({
      where: { workspaceId, origin: "AGENT", hostname: "agent-only-host" },
    });
    expect(totalServersForHost).toBe(1);

    const snapshot = await db.serverMetricSnapshot.findUniqueOrThrow({
      where: { localServerId: server.id },
    });
    expect(snapshot.cpuUsagePercent).toBe(42);
  });

  it("rejects with SERVER_MATCH_AMBIGUOUS when two servers each hold a claim for a different reported IP, writing nothing", async () => {
    const ipA = "5.6.7.8";
    const ipB = "9.9.9.9";

    const serverA = await db.localServer.create({
      data: { workspaceId, origin: "AGENT", displayName: "ambiguous-a" },
    });
    const serverB = await db.localServer.create({
      data: { workspaceId, origin: "AGENT", displayName: "ambiguous-b" },
    });
    await db.localServerAddress.create({
      data: {
        workspaceId,
        localServerId: serverA.id,
        address: ipA,
        family: "IPV4",
        scope: "GLOBAL",
        source: "AGENT",
        matchKey: ipA,
        isCurrent: true,
        isEnrollmentClaim: true,
      },
    });
    await db.localServerAddress.create({
      data: {
        workspaceId,
        localServerId: serverB.id,
        address: ipB,
        family: "IPV4",
        scope: "GLOBAL",
        source: "AGENT",
        matchKey: ipB,
        isCurrent: true,
        isEnrollmentClaim: true,
      },
    });

    const serverCountBefore = await db.localServer.count({
      where: { workspaceId },
    });

    const payload = parsePayload({
      hostname: "ambiguous-host",
      ips: [ipA, ipB],
    });

    await expect(
      serverMetricsService.processMetricsIngestion(ctx, payload),
    ).rejects.toMatchObject({
      name: "ServerMetricsError",
      code: "SERVER_MATCH_AMBIGUOUS",
    });

    const serverCountAfter = await db.localServer.count({
      where: { workspaceId },
    });
    expect(serverCountAfter).toBe(serverCountBefore);

    expect(
      await db.serverMetricSnapshot.findUnique({
        where: { localServerId: serverA.id },
      }),
    ).toBeNull();
    expect(
      await db.serverMetricSnapshot.findUnique({
        where: { localServerId: serverB.id },
      }),
    ).toBeNull();
  });

  it("ignores an ingest whose capturedAt is older than the existing snapshot, leaving the snapshot unchanged", async () => {
    const claimIp = "11.22.33.44";
    const server = await db.localServer.create({
      data: { workspaceId, origin: "AGENT", displayName: "ooo-server" },
    });
    await db.localServerAddress.create({
      data: {
        workspaceId,
        localServerId: server.id,
        address: claimIp,
        family: "IPV4",
        scope: "GLOBAL",
        source: "AGENT",
        matchKey: claimIp,
        isCurrent: true,
        isEnrollmentClaim: true,
      },
    });

    const firstPayload = parsePayload({
      hostname: "ooo-host",
      ips: [claimIp],
      capturedAt: new Date().toISOString(),
      cpuUsagePercent: 12.5,
    });
    const first = await serverMetricsService.processMetricsIngestion(
      ctx,
      firstPayload,
    );
    expect(first.code).toBe("SNAPSHOT_UPDATED");

    const olderPayload = parsePayload({
      hostname: "ooo-host",
      ips: [claimIp],
      capturedAt: new Date(Date.now() - 3_600_000).toISOString(),
      cpuUsagePercent: 99.9,
    });
    const second = await serverMetricsService.processMetricsIngestion(
      ctx,
      olderPayload,
    );
    expect(second).toEqual({
      status: 200,
      code: "SNAPSHOT_IGNORED_OUT_OF_ORDER",
      localServerId: server.id,
    });

    const snapshot = await db.serverMetricSnapshot.findUniqueOrThrow({
      where: { localServerId: server.id },
    });
    expect(snapshot.cpuUsagePercent).toBe(12.5);
  });

  it("reuses a prior AGENT-origin enrollment for the same hostname when the payload reports no global IPv4 (NAT-only)", async () => {
    const firstPayload = parsePayload({
      hostname: "nat-only-host",
      ips: ["10.0.0.5"],
      capturedAt: new Date(Date.now() - 60_000).toISOString(),
    });
    const first = await serverMetricsService.processMetricsIngestion(
      ctx,
      firstPayload,
    );
    expect(first).toMatchObject({ status: 201, code: "AGENT_ENROLLED" });

    const secondPayload = parsePayload({
      hostname: "nat-only-host",
      ips: ["10.0.0.6"],
      capturedAt: new Date().toISOString(),
    });
    const second = await serverMetricsService.processMetricsIngestion(
      ctx,
      secondPayload,
    );
    expect(second).toEqual({
      status: 200,
      code: "SNAPSHOT_UPDATED",
      localServerId: first.localServerId,
    });

    const totalServersForHost = await db.localServer.count({
      where: { workspaceId, origin: "AGENT", hostname: "nat-only-host" },
    });
    expect(totalServersForHost).toBe(1);
  });
});

// The snapshot table holds the current reading; ServerMetricSample accumulates
// the series the detail page charts. Both are written by the same ingest, so
// what is true of one (out-of-order rejection, redelivery tolerance) has to be
// true of the other.
describe("processMetricsIngestion() metric history", () => {
  let ctx: serverMetricsService.MetricsTokenContext;

  beforeAll(async () => {
    const created = await webhookTokensService.create(
      workspaceId,
      `${NAME_PREFIX}-history`,
    );
    ctx = { tokenId: created.id, workspaceId };
  });

  async function claimedServer(displayName: string, ip: string) {
    const server = await db.localServer.create({
      data: { workspaceId, origin: "AGENT", displayName },
    });
    await db.localServerAddress.create({
      data: {
        workspaceId,
        localServerId: server.id,
        address: ip,
        family: "IPV4",
        scope: "GLOBAL",
        source: "AGENT",
        matchKey: ip,
        isCurrent: true,
        isEnrollmentClaim: true,
      },
    });
    return server;
  }

  it("records a sample for the enrolling push and for every later one", async () => {
    const ip = "20.0.0.1";
    const first = await serverMetricsService.processMetricsIngestion(
      ctx,
      parsePayload({
        hostname: "history-host",
        ips: [ip],
        capturedAt: new Date(Date.now() - 120_000).toISOString(),
        cpuUsagePercent: 10,
      }),
    );
    expect(first.code).toBe("AGENT_ENROLLED");

    await serverMetricsService.processMetricsIngestion(
      ctx,
      parsePayload({
        hostname: "history-host",
        ips: [ip],
        capturedAt: new Date(Date.now() - 60_000).toISOString(),
        cpuUsagePercent: 20,
      }),
    );

    const samples = await db.serverMetricSample.findMany({
      where: { workspaceId, localServerId: first.localServerId },
      orderBy: { capturedAt: "asc" },
    });
    expect(samples.map((sample) => sample.cpuUsagePercent)).toEqual([10, 20]);
    expect(samples[0].uptimeSeconds).toBe(3600n);
  });

  it("records no sample for an out-of-order payload", async () => {
    const ip = "20.0.0.2";
    const server = await claimedServer("history-ooo", ip);

    await serverMetricsService.processMetricsIngestion(
      ctx,
      parsePayload({
        hostname: "history-ooo-host",
        ips: [ip],
        capturedAt: new Date().toISOString(),
        cpuUsagePercent: 30,
      }),
    );
    const stale = await serverMetricsService.processMetricsIngestion(
      ctx,
      parsePayload({
        hostname: "history-ooo-host",
        ips: [ip],
        capturedAt: new Date(Date.now() - 3_600_000).toISOString(),
        cpuUsagePercent: 99,
      }),
    );
    expect(stale.code).toBe("SNAPSHOT_IGNORED_OUT_OF_ORDER");

    const samples = await db.serverMetricSample.findMany({
      where: { workspaceId, localServerId: server.id },
    });
    expect(samples).toHaveLength(1);
    expect(samples[0].cpuUsagePercent).toBe(30);
  });

  it("survives a redelivered payload without failing the ingest", async () => {
    const ip = "20.0.0.3";
    const server = await claimedServer("history-redelivery", ip);
    const capturedAt = new Date().toISOString();

    const first = await serverMetricsService.processMetricsIngestion(
      ctx,
      parsePayload({
        hostname: "history-redelivery-host",
        ips: [ip],
        capturedAt,
        cpuUsagePercent: 44,
      }),
    );
    expect(first.code).toBe("SNAPSHOT_UPDATED");

    // Same capture instant: the snapshot guard rejects it, and the sample
    // insert must not raise a unique-constraint error that would surface as a
    // misclassified ADDRESS_CONFLICT.
    const repeat = await serverMetricsService.processMetricsIngestion(
      ctx,
      parsePayload({
        hostname: "history-redelivery-host",
        ips: [ip],
        capturedAt,
        cpuUsagePercent: 44,
      }),
    );
    expect(repeat.code).toBe("SNAPSHOT_IGNORED_OUT_OF_ORDER");

    const samples = await db.serverMetricSample.findMany({
      where: { workspaceId, localServerId: server.id },
    });
    expect(samples).toHaveLength(1);
  });

  it("removes a server's history with the server", async () => {
    const ip = "20.0.0.4";
    const result = await serverMetricsService.processMetricsIngestion(
      ctx,
      parsePayload({ hostname: "history-cascade-host", ips: [ip] }),
    );

    await db.localServer.delete({ where: { id: result.localServerId } });

    const remaining = await db.serverMetricSample.count({
      where: { localServerId: result.localServerId },
    });
    expect(remaining).toBe(0);
  });
});

// cpuTemperatureCelsius rides all three write paths: the enrolling insert
// (Prisma create), the first raw INSERT for an already-known server, and the
// ON CONFLICT DO UPDATE. A push without the key must overwrite with NULL so
// a stale reading never sticks.
describe("processMetricsIngestion() CPU temperature", () => {
  let ctx: serverMetricsService.MetricsTokenContext;

  beforeAll(async () => {
    const created = await webhookTokensService.create(
      workspaceId,
      `${NAME_PREFIX}-temperature`,
    );
    ctx = { tokenId: created.id, workspaceId };
  });

  async function snapshotAndSamples(localServerId: string) {
    const snapshot = await db.serverMetricSnapshot.findUniqueOrThrow({
      where: { localServerId },
    });
    const samples = await db.serverMetricSample.findMany({
      where: { localServerId },
      orderBy: { capturedAt: "asc" },
    });
    return { snapshot, samples };
  }

  it("stores it on enrollment, then clears it when a later push omits it", async () => {
    const ip = "21.0.0.1";
    const first = await serverMetricsService.processMetricsIngestion(
      ctx,
      parsePayload({
        hostname: "temp-host",
        ips: [ip],
        capturedAt: new Date(Date.now() - 120_000).toISOString(),
        temperatureCelsius: 54,
      }),
    );
    expect(first.code).toBe("AGENT_ENROLLED");
    let state = await snapshotAndSamples(first.localServerId);
    expect(state.snapshot.cpuTemperatureCelsius).toBe(54);
    expect(state.samples.map((s) => s.cpuTemperatureCelsius)).toEqual([54]);

    const second = await serverMetricsService.processMetricsIngestion(
      ctx,
      parsePayload({
        hostname: "temp-host",
        ips: [ip],
        capturedAt: new Date(Date.now() - 60_000).toISOString(),
        temperatureCelsius: 61.5,
      }),
    );
    expect(second.code).toBe("SNAPSHOT_UPDATED");
    state = await snapshotAndSamples(first.localServerId);
    expect(state.snapshot.cpuTemperatureCelsius).toBe(61.5);

    const third = await serverMetricsService.processMetricsIngestion(
      ctx,
      parsePayload({
        hostname: "temp-host",
        ips: [ip],
        capturedAt: new Date().toISOString(),
      }),
    );
    expect(third.code).toBe("SNAPSHOT_UPDATED");
    state = await snapshotAndSamples(first.localServerId);
    expect(state.snapshot.cpuTemperatureCelsius).toBeNull();
    expect(state.samples.map((s) => s.cpuTemperatureCelsius)).toEqual([
      54,
      61.5,
      null,
    ]);
  });

  it("stores it on the NAT-only enrollment path and clears it on the next push", async () => {
    const first = await serverMetricsService.processMetricsIngestion(
      ctx,
      parsePayload({
        hostname: "temp-nat-host",
        ips: ["10.9.0.5"],
        capturedAt: new Date(Date.now() - 60_000).toISOString(),
        temperatureCelsius: 47.2,
      }),
    );
    expect(first.code).toBe("AGENT_ENROLLED");
    let state = await snapshotAndSamples(first.localServerId);
    expect(state.snapshot.cpuTemperatureCelsius).toBe(47.2);

    await serverMetricsService.processMetricsIngestion(
      ctx,
      parsePayload({
        hostname: "temp-nat-host",
        ips: ["10.9.0.5"],
        capturedAt: new Date().toISOString(),
      }),
    );
    state = await snapshotAndSamples(first.localServerId);
    expect(state.snapshot.cpuTemperatureCelsius).toBeNull();
    expect(state.samples.map((s) => s.cpuTemperatureCelsius)).toEqual([
      47.2,
      null,
    ]);
  });

  it("stores it through the raw INSERT for a known server without a snapshot", async () => {
    const ip = "21.0.0.2";
    const server = await db.localServer.create({
      data: { workspaceId, origin: "AGENT", displayName: "temp-known" },
    });
    await db.localServerAddress.create({
      data: {
        workspaceId,
        localServerId: server.id,
        address: ip,
        family: "IPV4",
        scope: "GLOBAL",
        source: "AGENT",
        matchKey: ip,
        isCurrent: true,
        isEnrollmentClaim: true,
      },
    });

    const result = await serverMetricsService.processMetricsIngestion(
      ctx,
      parsePayload({
        hostname: "temp-known-host",
        ips: [ip],
        temperatureCelsius: 38.5,
      }),
    );
    expect(result.code).toBe("SNAPSHOT_UPDATED");
    const state = await snapshotAndSamples(server.id);
    expect(state.snapshot.cpuTemperatureCelsius).toBe(38.5);
    expect(state.samples.map((s) => s.cpuTemperatureCelsius)).toEqual([38.5]);
  });

  it("keeps an old-agent payload (no temperature) working and stores NULL", async () => {
    const result = await serverMetricsService.processMetricsIngestion(
      ctx,
      parsePayload({ hostname: "temp-old-agent", ips: ["21.0.0.3"] }),
    );
    expect(result.code).toBe("AGENT_ENROLLED");
    const state = await snapshotAndSamples(result.localServerId);
    expect(state.snapshot.cpuTemperatureCelsius).toBeNull();
    expect(state.samples.map((s) => s.cpuTemperatureCelsius)).toEqual([null]);
  });
});

// There is no tombstone: deleting an agent-only server removes the row, so an
// agent that keeps pushing enrolls again as a new entry.
describe("processMetricsIngestion() after deleteAgentServer()", () => {
  let ctx: serverMetricsService.MetricsTokenContext;

  beforeAll(async () => {
    const created = await webhookTokensService.create(
      workspaceId,
      `${NAME_PREFIX}-reenroll`,
    );
    ctx = { tokenId: created.id, workspaceId };
  });

  it.each([
    ["a NAT-only host", "reenroll-nat-host", "10.1.0.5"],
    ["a global-IPv4 host", "reenroll-global-host", "31.0.0.7"],
  ])(
    "re-enrolls %s as a new server on its next push",
    async (_label, hostname, ip) => {
      const first = await serverMetricsService.processMetricsIngestion(
        ctx,
        parsePayload({
          hostname,
          ips: [ip],
          capturedAt: new Date(Date.now() - 60_000).toISOString(),
        }),
      );
      expect(first).toMatchObject({ status: 201, code: "AGENT_ENROLLED" });

      await serversService.deleteAgentServer(workspaceId, first.localServerId);
      expect(
        await db.localServer.count({ where: { id: first.localServerId } }),
      ).toBe(0);

      const second = await serverMetricsService.processMetricsIngestion(
        ctx,
        parsePayload({
          hostname,
          ips: [ip],
          capturedAt: new Date().toISOString(),
        }),
      );
      expect(second).toMatchObject({ status: 201, code: "AGENT_ENROLLED" });
      expect(second.localServerId).not.toBe(first.localServerId);
    },
  );
});
