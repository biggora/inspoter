import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import {
  IntegrationError,
  type IntegrationErrorCode,
} from "@/lib/dashboards/integrations/core/errors";
import { appLink } from "@/lib/dashboards/integrations/core/links";
import {
  getCalendar,
  getDiskSpace,
  getHealth,
  getLibrary,
  getMissingCount,
  getQueue,
  getQueueStatus,
  getSystemStatus,
} from "@/lib/dashboards/integrations/servarr/client";
import {
  calendarWindow,
  mapDisk,
  mapHealth,
  mapQueue,
  mapQueueStatus,
  mapUpcoming,
  reduceLibrary,
} from "@/lib/dashboards/integrations/servarr/mappers";
import type {
  RadarrServarrConfig,
  ServarrConfig,
} from "@/lib/dashboards/integrations/servarr/schema";
import {
  SERVARR_LIBRARY_STATS,
  SERVARR_SECTIONS,
  SERVARR_STATS,
  type ServarrApp,
  type ServarrLibraryTotals,
  type ServarrPart,
  type ServarrPayload,
} from "@/lib/dashboards/integrations/servarr/types";

// Turns a connection and a widget config into a Servarr tile's payload.
// Server-only. Order of work:
//   1. system/status (cached 1 h) gates everything: it proves the key and that
//      the address is really this app, so a wrong address or key costs one
//      request and fails the tile with one clear code.
//   2. Only the sections the widget shows are read, in parallel, each through
//      `client.cached` under one resource per upstream document, so widgets on
//      one connection share every call; per-widget options (limit) apply after.
//   3. A section that times out or answers oddly is reported in `failed` and
//      the rest still render. Anything else (credentials, proxy, network) is a
//      connection problem and fails the whole tile with its code.

const MINUTE = 60_000;

const TTL = {
  status: { successTtlMs: 60 * MINUTE, errorTtlMs: MINUTE },
  live: { successTtlMs: 30_000, errorTtlMs: 30_000 },
  missing: { successTtlMs: 5 * MINUTE, errorTtlMs: MINUTE },
  calendar: { successTtlMs: 15 * MINUTE, errorTtlMs: MINUTE },
  disk: { successTtlMs: 5 * MINUTE, errorTtlMs: MINUTE },
  library: { successTtlMs: 30 * MINUTE, errorTtlMs: 5 * MINUTE },
};

/**
 * How long a poll waits for the library. Reading it can take seconds (1.5 MB
 * for ~120 Lidarr artists on a loaded NAS); past this the counter says
 * "loading" and the read finishes into the cache for the next poll.
 */
export const LIBRARY_WAIT_MS = 1_500;

/** Codes that are about one section, not about reaching the app at all. */
const SECTION_CODES: readonly IntegrationErrorCode[] = [
  "BAD_RESPONSE",
  "TIMEOUT",
];

const PENDING = Symbol("pending");

function waitOrPending<T>(
  work: Promise<T>,
  ms: number,
): Promise<T | typeof PENDING> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pending = new Promise<typeof PENDING>((resolve) => {
    timer = setTimeout(() => resolve(PENDING), ms);
  });
  return Promise.race([work, pending]).finally(() => clearTimeout(timer));
}

function codeOf(error: unknown): IntegrationErrorCode {
  // Anything that is not an IntegrationError is a bug; let it surface as such.
  if (error instanceof IntegrationError) return error.code;
  throw error;
}

/** Keeps the canonical order and drops repeats from a stored list. */
function ordered<T extends string>(canon: readonly T[], list: readonly T[]) {
  return canon.filter((value) => list.includes(value));
}

export async function resolveServarr(
  app: ServarrApp,
  client: ConnectionClient,
  config: ServarrConfig | RadarrServarrConfig,
  now: Date = new Date(),
): Promise<ServarrPayload> {
  const sections = ordered(SERVARR_SECTIONS, config.sections);
  const statKeys = ordered(SERVARR_STATS, config.stats);
  const wantStats = sections.includes("stats");
  const wants = (stat: (typeof statKeys)[number]) =>
    wantStats && statKeys.includes(stat);

  await client.cached(
    "system/status",
    () => getSystemStatus(client, app),
    TTL.status,
  );

  const payload: ServarrPayload = {
    app,
    appUrl: appLink(client.connection),
    sections,
    statKeys: wantStats ? statKeys : [],
    stats: null,
    health: null,
    queue: null,
    upcoming: null,
    disk: null,
    failed: {},
  };

  const tasks: { part: ServarrPart; run: () => Promise<void> }[] = [];
  const add = (part: ServarrPart, run: () => Promise<void>) =>
    tasks.push({ part, run });

  if (wantStats) {
    payload.stats = {
      missing: null,
      queued: null,
      queueAttention: "none",
      library: null,
      libraryPending: false,
    };
  }
  const stats = payload.stats;

  if (stats && wants("missing")) {
    add("missing", async () => {
      stats.missing = await client.cached(
        "wanted/missing",
        () => getMissingCount(client, app),
        TTL.missing,
      );
    });
  }

  if (stats && wants("queued")) {
    add("queued", async () => {
      const status = mapQueueStatus(
        await client.cached(
          "queue/status",
          () => getQueueStatus(client, app),
          TTL.live,
        ),
      );
      stats.queued = status.queued;
      stats.queueAttention = status.attention;
    });
  }

  if (stats && SERVARR_LIBRARY_STATS.some(wants)) {
    add("library", async () => {
      const load = client.cached<ServarrLibraryTotals>(
        "library",
        async () => reduceLibrary(await getLibrary(client, app)),
        TTL.library,
      );
      // The read goes on past the wait; its failure is cached and reported on
      // the poll that awaits it, so the stray promise must not go unhandled.
      load.catch(() => {});
      const totals = await waitOrPending(load, LIBRARY_WAIT_MS);
      if (totals === PENDING) stats.libraryPending = true;
      else stats.library = totals;
    });
  }

  if (sections.includes("health")) {
    add("health", async () => {
      payload.health = mapHealth(
        await client.cached("health", () => getHealth(client, app), TTL.live),
      );
    });
  }

  if (sections.includes("queue")) {
    add("queue", async () => {
      payload.queue = mapQueue(
        app,
        await client.cached("queue", () => getQueue(client, app), TTL.live),
        config.limit,
      );
    });
  }

  if (sections.includes("upcoming")) {
    const window = calendarWindow(now, config.daysAhead);
    const day = window.start.toISOString().slice(0, 10);
    add("upcoming", async () => {
      const raw = await client.cached(
        `calendar:${day}:${config.daysAhead}:${config.showUnmonitored}`,
        () =>
          getCalendar(client, app, {
            ...window,
            unmonitored: config.showUnmonitored,
          }),
        TTL.calendar,
      );
      payload.upcoming = {
        items: mapUpcoming(app, raw, {
          ...window,
          limit: config.limit,
          showUnmonitored: config.showUnmonitored,
          releaseTypes:
            "releaseTypes" in config ? config.releaseTypes : undefined,
        }),
        windowDays: config.daysAhead,
      };
    });
  }

  if (sections.includes("disk")) {
    add("disk", async () => {
      payload.disk = mapDisk(
        await client.cached(
          "diskspace",
          () => getDiskSpace(client, app),
          TTL.disk,
        ),
      );
    });
  }

  const results = await Promise.allSettled(tasks.map((task) => task.run()));
  const failures: { part: ServarrPart; error: unknown }[] = [];
  results.forEach((result, index) => {
    if (result.status === "rejected") {
      failures.push({ part: tasks[index].part, error: result.reason });
    }
  });

  for (const { error } of failures) {
    if (!SECTION_CODES.includes(codeOf(error))) throw error;
  }
  if (tasks.length > 0 && failures.length === tasks.length) {
    throw failures[0].error;
  }
  for (const { part, error } of failures) {
    payload.failed[part] = codeOf(error);
  }
  return payload;
}
