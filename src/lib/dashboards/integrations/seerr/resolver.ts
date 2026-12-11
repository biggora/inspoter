import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import { appLink } from "@/lib/dashboards/integrations/core/links";
import {
  loadMediaMeta,
  loadOpenIssues,
  loadRequestCounts,
  loadRequests,
  type SeerrMediaMeta,
  type SeerrRequestRow,
} from "@/lib/dashboards/integrations/seerr/client";
import type { SeerrConfig } from "@/lib/dashboards/integrations/seerr/schema";
import type {
  SeerrBadge,
  SeerrPayload,
  SeerrRequestItem,
} from "@/lib/dashboards/integrations/seerr/types";

// Turns a connection and a widget config into the Seerr tile's payload.
// Server-only. Every read goes through `client.cached()` (see ./client.ts), so
// widgets sharing a connection share the upstream calls; the config (which
// cells, how many rows) is applied afterwards.

/**
 * How long the tile waits for titles it has not seen before. A cold /movie/{id}
 * takes about a second, so ten new titles fit; anything slower shows as
 * "Movie #id" this time and the lookup keeps filling the cache for the next
 * poll. With the 5 s timeout of /request (client.ts) it stays inside the
 * 12 s widget deadline.
 */
export const META_BUDGET_MS = 5_000;
export const META_CONCURRENCY = 4;

/**
 * One state per request. Request status first (pending, declined, failed are
 * final), then the requested quality's media status for approved/completed
 * requests. MediaStatus 6 is BLOCKLISTED on Seerr and DELETED on Overseerr;
 * both read as "removed", as does Seerr's 7 (DELETED).
 */
export function deriveBadge(
  row: Pick<SeerrRequestRow, "status" | "mediaStatus" | "downloading">,
): SeerrBadge {
  switch (row.status) {
    case 1:
      return "pending";
    case 3:
      return "declined";
    case 4:
      return "failed";
    case 2:
    case 5:
      break;
    default:
      return "unknown";
  }
  if (row.mediaStatus === 6 || row.mediaStatus === 7) return "removed";
  if (row.downloading) return "downloading";
  if (row.mediaStatus === 5) return "available";
  if (row.mediaStatus === 4) return "partial";
  if (row.mediaStatus === 3) return "processing";
  return "approved";
}

const metaKey = (row: Pick<SeerrRequestRow, "mediaType" | "tmdbId">) =>
  `${row.mediaType}:${row.tmdbId}`;

/**
 * Titles for the rows, at most META_CONCURRENCY lookups at a time, for at most
 * META_BUDGET_MS. A lookup that fails leaves its row untitled — never the
 * widget. Lookups still running at the deadline carry on and land in the cache.
 */
async function resolveTitles(
  client: ConnectionClient,
  rows: readonly SeerrRequestRow[],
): Promise<Map<string, SeerrMediaMeta>> {
  const queue = [...new Map(rows.map((row) => [metaKey(row), row])).values()];
  const found = new Map<string, SeerrMediaMeta>();
  if (queue.length === 0) return found;

  const worker = async () => {
    for (let row = queue.shift(); row; row = queue.shift()) {
      try {
        found.set(
          metaKey(row),
          await loadMediaMeta(client, row.mediaType, row.tmdbId),
        );
      } catch (error) {
        if (!(error instanceof IntegrationError)) throw error;
      }
    }
  };
  const workers = Promise.all(
    Array.from({ length: Math.min(META_CONCURRENCY, queue.length) }, worker),
  );

  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, META_BUDGET_MS);
  });
  try {
    await Promise.race([workers, budget]);
  } finally {
    clearTimeout(timer);
  }
  // A snapshot: rows that resolve after the budget must not change a payload
  // that may already be on its way to the browser.
  return new Map(found);
}

function settledValue<T>(result: PromiseSettledResult<T>): T | "unavailable" {
  return result.status === "fulfilled" ? result.value : "unavailable";
}

export async function resolve(
  client: ConnectionClient,
  config: SeerrConfig,
): Promise<SeerrPayload> {
  const wantCounts = config.counts.length > 0;
  const [counts, issues, page] = await Promise.allSettled([
    wantCounts ? loadRequestCounts(client) : null,
    config.showIssues ? loadOpenIssues(client) : null,
    config.showRequests
      ? loadRequests(client, config.statusFilter, config.sort)
      : null,
  ]);

  // A section that fails shows as "unavailable"; the widget fails only when
  // every section it shows does (then with that error's code). Anything but an
  // IntegrationError is a bug and surfaces as one.
  const enabled = [
    wantCounts && counts,
    config.showIssues && issues,
    config.showRequests && page,
  ].filter((result) => result !== false);
  const failures = enabled.flatMap((result) =>
    result.status === "rejected" ? [result.reason as unknown] : [],
  );
  const bug = failures.find((error) => !(error instanceof IntegrationError));
  if (bug !== undefined) throw bug;
  if (enabled.length > 0 && failures.length === enabled.length) {
    throw failures[0];
  }

  let requests: SeerrPayload["requests"] = null;
  let requestsTotal: number | null = null;
  if (config.showRequests) {
    if (page.status === "fulfilled" && page.value) {
      const rows = page.value.rows.slice(0, config.limit);
      const titles = await resolveTitles(client, rows);
      requestsTotal = page.value.total;
      requests = rows.map((row): SeerrRequestItem => {
        const meta = titles.get(metaKey(row));
        return {
          id: row.id,
          mediaType: row.mediaType,
          tmdbId: row.tmdbId,
          title: meta?.title ?? null,
          year: meta?.year ?? null,
          posterPath: config.showPosters ? (meta?.posterPath ?? null) : null,
          requester: config.showRequester ? row.requester : null,
          requestedAt: row.createdAt,
          is4k: row.is4k,
          badge: deriveBadge(row),
          href: appLink(client.connection, `${row.mediaType}/${row.tmdbId}`),
        };
      });
    } else {
      requests = "unavailable";
    }
  }

  return {
    counts: wantCounts ? settledValue(counts) : null,
    countFields: config.counts,
    openIssues: config.showIssues ? settledValue(issues) : null,
    requests,
    requestsTotal,
    showPosters: config.showPosters,
    appUrl: appLink(client.connection),
  };
}
