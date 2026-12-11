import { apiKeyHeaders } from "@/lib/dashboards/integrations/core/auth";
import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import type { ProbeResult } from "@/lib/dashboards/integrations/core/probe";
import type { ServarrApp } from "@/lib/dashboards/integrations/servarr/types";

// The API client the three Servarr apps share. Radarr and Sonarr (v4) speak
// /api/v3, Lidarr /api/v1; the resources this widget reads are otherwise the
// same documents. Server-only. Every call:
//   - sends the key as X-Api-Key, never in the URL (it would land in access
//     logs); a proxy credential, if the connection has one, is added by the
//     connection client as Authorization;
//   - stays under /api/v…/ — behind the usual "SSO proxy with an /api bypass"
//     setup, /ping and the bare /api are redirected to the login page;
//   - throws IntegrationError (client.json does: 401/403 → AUTH_FAILED, a web
//     page → SSO_REDIRECT, anything else unexpected → BAD_RESPONSE).

interface ServarrApi {
  prefix: "/api/v3" | "/api/v1";
  /** `appName` of system/status — tells a Sonarr behind a Radarr URL apart. */
  appName: string;
  /** Library endpoint: movies / series / artists. */
  library: string;
  /** Query flags that embed the media into queue records. */
  queueInclude: Record<string, boolean>;
  /** Query flags that embed the parent into calendar items. */
  calendarInclude: Record<string, boolean>;
}

export const SERVARR_API: Record<ServarrApp, ServarrApi> = {
  radarr: {
    prefix: "/api/v3",
    appName: "Radarr",
    library: "/movie",
    queueInclude: { includeMovie: true, includeUnknownMovieItems: true },
    calendarInclude: {},
  },
  sonarr: {
    prefix: "/api/v3",
    appName: "Sonarr",
    library: "/series",
    queueInclude: {
      includeSeries: true,
      includeEpisode: true,
      includeUnknownSeriesItems: true,
    },
    calendarInclude: { includeSeries: true },
  },
  lidarr: {
    prefix: "/api/v1",
    appName: "Lidarr",
    library: "/artist",
    queueInclude: {
      includeArtist: true,
      includeAlbum: true,
      includeUnknownArtistItems: true,
    },
    calendarInclude: { includeArtist: true },
  },
};

/**
 * Queue records per request. The embedded media objects cost ~4.5 KB per
 * record (measured on Radarr 7), so the page stays small; Sonarr and Lidarr
 * rows are per episode / album and are grouped by download afterwards.
 */
export const QUEUE_PAGE_SIZE = 10;

const LIGHT_TIMEOUT_MS = 6_000;
const MEDIUM_TIMEOUT_MS = 8_000;
const LIBRARY_TIMEOUT_MS = 30_000;
/** The integration fetch ceiling; ~12.6 KB per Lidarr artist, ~6 KB per movie. */
const LIBRARY_MAX_BYTES = 16 * 1024 * 1024;

type Query = Record<string, string | number | boolean>;

function get<T>(
  client: ConnectionClient,
  app: ServarrApp,
  path: string,
  options: { query?: Query; timeoutMs?: number; maxBytes?: number } = {},
): Promise<T> {
  return client.json<T>({
    path: `${SERVARR_API[app].prefix}${path}`,
    query: options.query,
    headers: {
      ...apiKeyHeaders(client.connection.secret),
      Accept: "application/json",
    },
    timeoutMs: options.timeoutMs ?? LIGHT_TIMEOUT_MS,
    maxBytes: options.maxBytes,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    throw new IntegrationError("BAD_RESPONSE", "Expected a JSON array");
  }
  return value;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new IntegrationError("BAD_RESPONSE", "Expected a JSON object");
  }
  return value;
}

export interface ServarrSystemStatus {
  appName: string;
  version: string | null;
}

/**
 * GET {api}/system/status — needs the key, so a 200 proves address, URL base
 * and key together. A different Servarr app at the address is BAD_RESPONSE.
 */
export async function getSystemStatus(
  client: ConnectionClient,
  app: ServarrApp,
): Promise<ServarrSystemStatus> {
  const status = asRecord(await get<unknown>(client, app, "/system/status"));
  const appName = typeof status.appName === "string" ? status.appName : "";
  if (appName.toLowerCase() !== SERVARR_API[app].appName.toLowerCase()) {
    throw new IntegrationError(
      "BAD_RESPONSE",
      `The address does not answer as ${SERVARR_API[app].appName}`,
    );
  }
  return {
    appName,
    version: typeof status.version === "string" ? status.version : null,
  };
}

export async function probeServarr(
  client: ConnectionClient,
  app: ServarrApp,
): Promise<ProbeResult> {
  const status = await getSystemStatus(client, app);
  return { version: status.version, authVerified: true };
}

/** GET {api}/health — only non-ok checks; an empty array is healthy. */
export async function getHealth(
  client: ConnectionClient,
  app: ServarrApp,
): Promise<unknown[]> {
  return asArray(await get<unknown>(client, app, "/health"));
}

/** GET {api}/queue/status — counts from memory, cheap. */
export async function getQueueStatus(
  client: ConnectionClient,
  app: ServarrApp,
): Promise<Record<string, unknown>> {
  return asRecord(await get<unknown>(client, app, "/queue/status"));
}

/**
 * GET {api}/queue — the first page, soonest done first. `sortDirection` is
 * explicit: omitted, the apps sort descending.
 */
export async function getQueue(
  client: ConnectionClient,
  app: ServarrApp,
): Promise<{ totalRecords: number | null; records: unknown[] }> {
  const page = asRecord(
    await get<unknown>(client, app, "/queue", {
      query: {
        page: 1,
        pageSize: QUEUE_PAGE_SIZE,
        sortKey: "timeleft",
        sortDirection: "ascending",
        ...SERVARR_API[app].queueInclude,
      },
      timeoutMs: MEDIUM_TIMEOUT_MS,
    }),
  );
  return {
    totalRecords:
      typeof page.totalRecords === "number" ? page.totalRecords : null,
    records: asArray(page.records),
  };
}

async function missingTotal(
  client: ConnectionClient,
  app: ServarrApp,
  pageSize: number,
): Promise<number | null> {
  const page = asRecord(
    await get<unknown>(client, app, "/wanted/missing", {
      query: { page: 1, pageSize, monitored: true },
      timeoutMs: MEDIUM_TIMEOUT_MS,
    }),
  );
  return typeof page.totalRecords === "number" ? page.totalRecords : null;
}

/**
 * Monitored items without a file. `pageSize=0` returns just the count (~130 B
 * on current versions); an older version that refuses it, or answers without
 * `totalRecords`, is asked again with `pageSize=1`. No `sortKey`: sorting is
 * what makes this query slow on large libraries.
 */
export async function getMissingCount(
  client: ConnectionClient,
  app: ServarrApp,
): Promise<number> {
  let total: number | null = null;
  try {
    total = await missingTotal(client, app, 0);
  } catch (error) {
    const refused =
      error instanceof IntegrationError &&
      error.code === "BAD_RESPONSE" &&
      error.status !== undefined &&
      error.status >= 400 &&
      error.status < 500;
    if (!refused) throw error;
  }
  total ??= await missingTotal(client, app, 1);
  if (total === null) {
    throw new IntegrationError("BAD_RESPONSE", "No totalRecords in the answer");
  }
  return total;
}

/** GET {api}/calendar for [start, end). */
export async function getCalendar(
  client: ConnectionClient,
  app: ServarrApp,
  window: { start: Date; end: Date; unmonitored: boolean },
): Promise<unknown[]> {
  return asArray(
    await get<unknown>(client, app, "/calendar", {
      query: {
        start: window.start.toISOString(),
        end: window.end.toISOString(),
        unmonitored: window.unmonitored,
        ...SERVARR_API[app].calendarInclude,
      },
      timeoutMs: MEDIUM_TIMEOUT_MS,
    }),
  );
}

/** GET {api}/diskspace — every mount the app sees, duplicates included. */
export async function getDiskSpace(
  client: ConnectionClient,
  app: ServarrApp,
): Promise<unknown[]> {
  return asArray(
    await get<unknown>(client, app, "/diskspace", {
      timeoutMs: MEDIUM_TIMEOUT_MS,
    }),
  );
}

/**
 * The whole library (no count-only route exists in any of the three APIs).
 * Expensive: opt-in, cached long, and reduced to totals right away.
 */
export async function getLibrary(
  client: ConnectionClient,
  app: ServarrApp,
): Promise<unknown[]> {
  return asArray(
    await get<unknown>(client, app, SERVARR_API[app].library, {
      query: app === "radarr" ? { excludeLocalCovers: true } : undefined,
      timeoutMs: LIBRARY_TIMEOUT_MS,
      maxBytes: LIBRARY_MAX_BYTES,
    }),
  );
}
