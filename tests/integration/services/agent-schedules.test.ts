import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { updateAgentAsToken } from "@/lib/services/agent-config-token";
import { db } from "@/lib/db";
import * as agentsService from "@/lib/services/agents";
import * as runsService from "@/lib/services/agent-runs";
import * as schedulesService from "@/lib/services/agent-schedules";

// Materialization. The two properties worth proving are that a single
// occurrence produces exactly one run no matter how many ticks race for it, and
// that a workspace with no model configured still advances instead of piling up
// failed runs forever.

let workspaceId: string;
let unconfiguredWorkspaceId: string;
let agentId: string;
let unconfiguredAgentId: string;

function runtimeAt(now: Date): runsService.AgentRunRuntime {
  return { now: () => now, leaseToken: () => randomUUID() };
}

async function makeWorkspace(slugPrefix: string): Promise<string> {
  const workspace = await db.workspace.create({
    data: {
      name: "Agent schedules test workspace",
      slug: `${slugPrefix}-${randomUUID()}`,
      updatedAt: new Date(),
    },
  });
  return workspace.id;
}

async function giveLlmCredential(id: string): Promise<void> {
  await db.providerCredential.create({
    data: {
      workspaceId: id,
      provider: "OPENAI_COMPATIBLE",
      label: "Mock model",
      encryptedData: "x",
      iv: "x",
      authTag: "x",
      maskedHint: "****",
    },
  });
}

beforeAll(async () => {
  workspaceId = await makeWorkspace("agent-schedules");
  unconfiguredWorkspaceId = await makeWorkspace("agent-schedules-nollm");
  await giveLlmCredential(workspaceId);
});

afterAll(async () => {
  for (const id of [workspaceId, unconfiguredWorkspaceId]) {
    if (id) await db.workspace.delete({ where: { id } }).catch(() => {});
  }
});

beforeEach(async () => {
  const workspaces = { in: [workspaceId, unconfiguredWorkspaceId] };
  await db.agentRun.deleteMany({ where: { workspaceId: workspaces } });
  await db.agentSchedule.deleteMany({ where: { workspaceId: workspaces } });
  await db.agent.deleteMany({ where: { workspaceId: workspaces } });

  agentId = (
    await agentsService.createAgent(workspaceId, {
      name: "Night watch",
      instructions: "Summarize what broke overnight.",
      scopes: ["logs:read"],
    })
  ).id;
  unconfiguredAgentId = (
    await agentsService.createAgent(unconfiguredWorkspaceId, {
      name: "Night watch",
      instructions: "Summarize what broke overnight.",
    })
  ).id;
});

async function makeDueSchedule(
  targetWorkspaceId: string,
  targetAgentId: string,
) {
  const schedule = await schedulesService.createSchedule(
    targetWorkspaceId,
    targetAgentId,
    {
      name: "Hourly",
      kind: "INTERVAL",
      intervalSeconds: 3_600,
      timeZone: "UTC",
      input: "check the logs",
    },
  );
  // Drag the occurrence into the past so this tick sees it as due.
  await db.agentSchedule.update({
    where: { id: schedule.id },
    data: { nextRunAt: new Date(Date.now() - 60_000) },
  });
  return schedule;
}

describe("createSchedule", () => {
  it("computes the first occurrence from the injected clock", async () => {
    const now = new Date("2026-03-01T10:00:00.000Z");
    const schedule = await schedulesService.createSchedule(
      workspaceId,
      agentId,
      {
        name: "Daily 09:00 UTC",
        kind: "DAILY",
        minuteOfDay: 9 * 60,
        timeZone: "UTC",
      },
      runtimeAt(now),
    );
    expect(schedule.nextRunAt.toISOString()).toBe("2026-03-02T09:00:00.000Z");
  });

  it("refuses a schedule for an agent in another workspace", async () => {
    await expect(
      schedulesService.createSchedule(workspaceId, unconfiguredAgentId, {
        name: "Nope",
        kind: "INTERVAL",
        intervalSeconds: 3_600,
        timeZone: "UTC",
      }),
    ).rejects.toBeInstanceOf(agentsService.AgentNotFoundError);
  });

  it("re-dates the occurrence when the recurrence changes, not when the name does", async () => {
    const schedule = await schedulesService.createSchedule(
      workspaceId,
      agentId,
      {
        name: "Hourly",
        kind: "INTERVAL",
        intervalSeconds: 3_600,
        timeZone: "UTC",
      },
      runtimeAt(new Date("2026-03-01T10:00:00.000Z")),
    );

    const renamed = await schedulesService.updateSchedule(
      workspaceId,
      schedule.id,
      { name: "Renamed" },
      runtimeAt(new Date("2026-03-01T12:00:00.000Z")),
    );
    expect(renamed.nextRunAt.getTime()).toBe(schedule.nextRunAt.getTime());

    const retimed = await schedulesService.updateSchedule(
      workspaceId,
      schedule.id,
      { intervalSeconds: 7_200 },
      runtimeAt(new Date("2026-03-01T12:00:00.000Z")),
    );
    expect(retimed.nextRunAt.toISOString()).toBe("2026-03-01T14:00:00.000Z");
  });
});

describe("createRun inside a transaction (SEC-C2R-002)", () => {
  it("commits the run with the transaction and leaves none when it rolls back", async () => {
    const input = {
      agentId,
      trigger: "SCHEDULE" as const,
      idempotencyKey: `tx:${randomUUID()}`,
      input: "x",
    };
    await expect(
      db.$transaction(async (tx) => {
        const run = await runsService.createRun(
          workspaceId,
          input,
          undefined,
          tx,
        );
        expect(run).not.toBeNull();
        // Not visible outside the open transaction: it was written on tx.
        expect(await db.agentRun.count({ where: { workspaceId } })).toBe(0);
        throw new Error("force rollback");
      }),
    ).rejects.toThrow("force rollback");
    expect(await db.agentRun.count({ where: { workspaceId } })).toBe(0);

    await db.$transaction((tx) =>
      runsService.createRun(workspaceId, input, undefined, tx),
    );
    expect(await db.agentRun.count({ where: { workspaceId } })).toBe(1);
  });

  it("logs a run that could not be created and keeps sweeping", async () => {
    await makeDueSchedule(workspaceId, agentId);
    await db.logEntry.deleteMany({ where: { workspaceId } });
    const spy = vi
      .spyOn(db, "$transaction")
      .mockRejectedValueOnce(new Error("pool exhausted") as never);
    try {
      expect(await schedulesService.materializeDueSchedules(10)).toBe(0);
    } finally {
      spy.mockRestore();
    }
    await vi.waitFor(async () => {
      const entry = await db.logEntry.findFirst({
        where: { workspaceId, source: "agent-schedules", level: "error" },
      });
      expect(entry?.details).toContain("pool exhausted");
    });
  });

  it("logs nothing for a paused agent", async () => {
    await agentsService.updateAgent(workspaceId, agentId, { isActive: false });
    await makeDueSchedule(workspaceId, agentId);
    await db.logEntry.deleteMany({ where: { workspaceId } });

    expect(await schedulesService.materializeDueSchedules(10)).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(
      await db.logEntry.count({
        where: { workspaceId, source: "agent-schedules" },
      }),
    ).toBe(0);
  });
});

describe("materializeDueSchedules", () => {
  it("creates one run and moves the occurrence forward", async () => {
    const schedule = await makeDueSchedule(workspaceId, agentId);

    expect(await schedulesService.materializeDueSchedules(10)).toBe(1);

    const runs = await db.agentRun.findMany({ where: { workspaceId } });
    expect(runs).toHaveLength(1);
    expect(runs[0].trigger).toBe("SCHEDULE");
    expect(runs[0].input).toBe("check the logs");
    expect(runs[0].sourceScheduleId).toBe(schedule.id);

    const after = await db.agentSchedule.findFirstOrThrow({
      where: { id: schedule.id },
    });
    expect(after.nextRunAt.getTime()).toBeGreaterThan(Date.now());
    expect(after.lastRunAt).not.toBeNull();

    // Nothing is due any more, so a second sweep is a no-op.
    expect(await schedulesService.materializeDueSchedules(10)).toBe(0);
  });

  it("creates exactly one run when two sweeps race on the same occurrence", async () => {
    await makeDueSchedule(workspaceId, agentId);

    const [a, b] = await Promise.all([
      schedulesService.materializeDueSchedules(10),
      schedulesService.materializeDueSchedules(10),
    ]);

    expect(a + b).toBe(1);
    expect(await db.agentRun.count({ where: { workspaceId } })).toBe(1);
  });

  it("skips an inactive schedule", async () => {
    const schedule = await makeDueSchedule(workspaceId, agentId);
    await schedulesService.updateSchedule(workspaceId, schedule.id, {
      isActive: false,
    });
    // The update left nextRunAt where it was, so only isActive can be the
    // reason nothing fires.
    await db.agentSchedule.update({
      where: { id: schedule.id },
      data: { nextRunAt: new Date(Date.now() - 60_000) },
    });

    expect(await schedulesService.materializeDueSchedules(10)).toBe(0);
    expect(await db.agentRun.count({ where: { workspaceId } })).toBe(0);
  });

  it("does not fire a schedule disabled after the sweep read it (SEC-C2-002)", async () => {
    const schedule = await makeDueSchedule(workspaceId, agentId);
    const due = await db.agentSchedule.findFirstOrThrow({
      where: { id: schedule.id },
    });
    // The operator disables it between the sweep's read and its advance.
    const realFindMany = db.agentSchedule.findMany.bind(db.agentSchedule);
    const spy = vi
      .spyOn(db.agentSchedule, "findMany")
      .mockImplementationOnce((async (
        args: Parameters<typeof realFindMany>[0],
      ) => {
        const found = await realFindMany(args);
        await db.agentSchedule.update({
          where: { id: schedule.id },
          data: { isActive: false },
        });
        return found;
      }) as never);
    try {
      expect(await schedulesService.materializeDueSchedules(10)).toBe(0);
    } finally {
      spy.mockRestore();
    }

    expect(await db.agentRun.count({ where: { workspaceId } })).toBe(0);
    const after = await db.agentSchedule.findFirstOrThrow({
      where: { id: schedule.id },
    });
    expect(after.nextRunAt).toEqual(due.nextRunAt);
  });

  it("creates no run for a schedule disabled, or an agent paused, after the advance (SEC-C2-002)", async () => {
    for (const disable of ["schedule", "agent"] as const) {
      await db.agentRun.deleteMany({ where: { workspaceId } });
      await db.agentSchedule.deleteMany({ where: { workspaceId } });
      await db.agent.update({
        where: { id: agentId },
        data: { isActive: true },
      });
      const schedule = await makeDueSchedule(workspaceId, agentId);
      // The credential lookup runs after the advance and before the run is
      // created: that is where the operator's write lands.
      const realCount = db.providerCredential.count.bind(db.providerCredential);
      const spy = vi
        .spyOn(db.providerCredential, "count")
        .mockImplementationOnce((async (
          args: Parameters<typeof realCount>[0],
        ) => {
          const count = await realCount(args);
          if (disable === "schedule") {
            await db.agentSchedule.update({
              where: { id: schedule.id },
              data: { isActive: false },
            });
          } else {
            await db.agent.update({
              where: { id: agentId },
              data: { isActive: false },
            });
          }
          return count;
        }) as never);
      try {
        expect(await schedulesService.materializeDueSchedules(10)).toBe(0);
      } finally {
        spy.mockRestore();
      }
      expect(await db.agentRun.count({ where: { workspaceId } })).toBe(0);
    }
  });

  it("advances a workspace with no model configured without queueing a run", async () => {
    const schedule = await makeDueSchedule(
      unconfiguredWorkspaceId,
      unconfiguredAgentId,
    );

    expect(await schedulesService.materializeDueSchedules(10)).toBe(0);
    expect(
      await db.agentRun.count({
        where: { workspaceId: unconfiguredWorkspaceId },
      }),
    ).toBe(0);

    const after = await db.agentSchedule.findFirstOrThrow({
      where: { id: schedule.id },
    });
    expect(after.nextRunAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("keeps sweeping when one agent is paused", async () => {
    await agentsService.updateAgent(workspaceId, agentId, { isActive: false });
    const schedule = await makeDueSchedule(workspaceId, agentId);

    expect(await schedulesService.materializeDueSchedules(10)).toBe(0);

    const after = await db.agentSchedule.findFirstOrThrow({
      where: { id: schedule.id },
    });
    expect(after.nextRunAt.getTime()).toBeGreaterThan(Date.now());
  });
});

describe("deleteSchedule", () => {
  it("removes the schedule and leaves its runs behind", async () => {
    const schedule = await makeDueSchedule(workspaceId, agentId);
    await schedulesService.materializeDueSchedules(10);

    await schedulesService.deleteSchedule(workspaceId, schedule.id);

    const runs = await db.agentRun.findMany({ where: { workspaceId } });
    expect(runs).toHaveLength(1);
    expect(runs[0].scheduleId).toBeNull();
    expect(runs[0].sourceScheduleId).toBe(schedule.id);
  });

  it("does not disclose a schedule from another workspace", async () => {
    const schedule = await makeDueSchedule(
      unconfiguredWorkspaceId,
      unconfiguredAgentId,
    );
    await expect(
      schedulesService.deleteSchedule(workspaceId, schedule.id),
    ).rejects.toBeInstanceOf(schedulesService.AgentScheduleNotFoundError);
  });
});

// FR-AGT-007 / AC-AGT-019: while a token's prompt edit is unreviewed, creating
// an active schedule and enabling one need the operator's acknowledgement of
// that very edit, and both take the agent's flag lock so a token write racing
// them is caught on one side or the other.
describe("an unreviewed token edit", () => {
  const EDIT_AT = new Date("2026-12-14T09:00:00.000Z");
  const OTHER_AT = new Date("2026-12-14T09:30:00.000Z");
  const ack = {
    acknowledgeTokenEdit: true,
    expectedTokenPromptEditAt: EDIT_AT,
  };
  const input = {
    name: "Hourly",
    kind: "INTERVAL" as const,
    intervalSeconds: 3_600,
    timeZone: "UTC",
  };

  async function flag(pending = true, at: Date | null = EDIT_AT) {
    await db.agent.update({
      where: { id: agentId },
      data: {
        tokenPromptEditPending: pending,
        tokenPromptEditAt: at,
        tokenPromptEditTokenId: "tok-1",
      },
    });
  }

  const count = () => db.agentSchedule.count({ where: { workspaceId } });
  const unreviewed = { code: "AGENT_TOKEN_EDIT_UNREVIEWED" };

  it.each([
    ["omits isActive", {}],
    ["asks for isActive: true", { isActive: true }],
  ])(
    "refuses a schedule that %s, without an acknowledgement",
    async (_l, extra) => {
      await flag();

      await expect(
        schedulesService.createSchedule(workspaceId, agentId, {
          ...input,
          ...extra,
        }),
      ).rejects.toMatchObject(unreviewed);
      expect(await count()).toBe(0);
    },
  );

  it("lets an inactive schedule through without one, and creates an active one with the right date", async () => {
    await flag();

    const paused = await schedulesService.createSchedule(workspaceId, agentId, {
      ...input,
      isActive: false,
    });
    const active = await schedulesService.createSchedule(
      workspaceId,
      agentId,
      input,
      undefined,
      ack,
    );

    expect(paused.isActive).toBe(false);
    expect(active.isActive).toBe(true);
    // An acknowledgement does not clear the flag.
    expect(
      (await db.agent.findUniqueOrThrow({ where: { id: agentId } }))
        .tokenPromptEditPending,
    ).toBe(true);
  });

  it("treats an acknowledgement without the date as none", async () => {
    await flag();

    await expect(
      schedulesService.createSchedule(workspaceId, agentId, input, undefined, {
        acknowledgeTokenEdit: true,
      }),
    ).rejects.toMatchObject(unreviewed);
    expect(await count()).toBe(0);
  });

  it("refuses an acknowledgement of a date that is not the stored one", async () => {
    await flag();

    await expect(
      schedulesService.createSchedule(workspaceId, agentId, input, undefined, {
        acknowledgeTokenEdit: true,
        expectedTokenPromptEditAt: OTHER_AT,
      }),
    ).rejects.toMatchObject(unreviewed);
    expect(await count()).toBe(0);
  });

  it("creates an active schedule freely when no edit is pending", async () => {
    const created = await schedulesService.createSchedule(
      workspaceId,
      agentId,
      input,
    );

    expect(created.isActive).toBe(true);
  });

  it("moves the agent's updatedAt when it creates an active schedule, so a token write that read it earlier fails its guard", async () => {
    const before = (
      await db.agent.findUniqueOrThrow({ where: { id: agentId } })
    ).updatedAt;
    await schedulesService.createSchedule(workspaceId, agentId, input);

    const after = (await db.agent.findUniqueOrThrow({ where: { id: agentId } }))
      .updatedAt;
    expect(after.getTime()).toBeGreaterThan(before.getTime());
  });

  describe("enabling a paused schedule", () => {
    async function paused() {
      return schedulesService.createSchedule(workspaceId, agentId, {
        ...input,
        isActive: false,
      });
    }

    it("needs the acknowledgement, and passes with it", async () => {
      const schedule = await paused();
      await flag();

      await expect(
        schedulesService.updateSchedule(workspaceId, schedule.id, {
          isActive: true,
        }),
      ).rejects.toMatchObject(unreviewed);
      await expect(
        schedulesService.updateSchedule(
          workspaceId,
          schedule.id,
          { isActive: true },
          undefined,
          { acknowledgeTokenEdit: true, expectedTokenPromptEditAt: OTHER_AT },
        ),
      ).rejects.toMatchObject(unreviewed);
      expect(
        (
          await db.agentSchedule.findUniqueOrThrow({
            where: { id: schedule.id },
          })
        ).isActive,
      ).toBe(false);

      const enabled = await schedulesService.updateSchedule(
        workspaceId,
        schedule.id,
        { isActive: true },
        undefined,
        ack,
      );
      expect(enabled.isActive).toBe(true);
    });

    it("is not needed to pause, rename or re-save an active schedule", async () => {
      const active = await schedulesService.createSchedule(
        workspaceId,
        agentId,
        input,
      );
      await flag();

      await schedulesService.updateSchedule(workspaceId, active.id, {
        name: "Renamed",
        isActive: true,
      });
      const stopped = await schedulesService.updateSchedule(
        workspaceId,
        active.id,
        { isActive: false },
      );
      expect(stopped.isActive).toBe(false);
    });

    it("enables freely when no edit is pending", async () => {
      const schedule = await paused();

      const enabled = await schedulesService.updateSchedule(
        workspaceId,
        schedule.id,
        { isActive: true },
      );
      expect(enabled.isActive).toBe(true);
    });
  });

  describe("races with a token write", () => {
    const tokenWriter = {
      tokenId: "tok-race",
      tokenName: "race bot",
      workspaceId: "",
      scopes: ["agents:read", "agents:write", "logs:read"] as const,
    };

    it("a token rewrite between the read and the lock fails the lock: 409, no schedule", async () => {
      await expect(
        schedulesService.createSchedule(
          workspaceId,
          agentId,
          input,
          undefined,
          {
            seam: {
              afterRead: async () => {
                await updateAgentAsToken(
                  {
                    ...tokenWriter,
                    workspaceId,
                    scopes: [...tokenWriter.scopes],
                  },
                  agentId,
                  { instructions: "Rewritten while the operator clicked." },
                  "mcp",
                );
              },
            },
          },
        ),
      ).rejects.toMatchObject(unreviewed);
      expect(await count()).toBe(0);
    });

    it("a token write during the operator's transaction fails its guard, retries, and meets the schedule", async () => {
      const attempts: number[] = [];
      let tokenWrite: Promise<unknown> | undefined;

      await schedulesService.createSchedule(
        workspaceId,
        agentId,
        input,
        undefined,
        {
          seam: {
            afterLock: async () => {
              tokenWrite = updateAgentAsToken(
                {
                  ...tokenWriter,
                  workspaceId,
                  scopes: [...tokenWriter.scopes],
                },
                agentId,
                { instructions: "Rewritten during the transaction." },
                "mcp",
                {
                  now: () => new Date(),
                  afterGuardRead: (attempt) => {
                    attempts.push(attempt);
                  },
                },
              ).catch((error: unknown) => error);
              await vi.waitFor(() => expect(attempts).toEqual([0]));
              // Let its conditional write reach the row the lock holds.
              await new Promise((resolve) => setTimeout(resolve, 250));
            },
          },
        },
      );

      const outcome = await tokenWrite;
      expect(outcome).toMatchObject({ code: "AGENT_SCHEDULED" });
      // The hook runs after the rules pass: the retry was refused before it.
      expect(attempts).toEqual([0]);
      expect(
        (await db.agent.findUniqueOrThrow({ where: { id: agentId } }))
          .instructions,
      ).toBe("Summarize what broke overnight.");
      // The refusal's warning is written fire-and-forget: wait for it so it
      // cannot land after the workspace is torn down.
      await vi.waitFor(async () => {
        expect(
          await db.logEntry.count({
            where: { workspaceId, source: "agent-config-token" },
          }),
        ).toBeGreaterThan(0);
      });
    });
  });
});
