import { z } from "zod";
import {
  errorResult,
  jsonResult,
  readTool,
} from "@/lib/agents/integrations/apps/shared";
import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import { guardAuth } from "@/lib/dashboards/integrations/core/auth-latch";
import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import { sessionKey } from "@/lib/dashboards/integrations/core/session";
import {
  get,
  loadRequests,
  narrowMediaMeta,
} from "@/lib/dashboards/integrations/seerr/client";
import {
  SEERR_REQUEST_FILTERS,
  SEERR_REQUEST_SORTS,
} from "@/lib/dashboards/integrations/seerr/types";

// Read tools over Seerr. Seerr's API key is an administrator key, so every
// upstream document is narrowed to the fields below before the model sees it:
// `mediaInfo.requests[].requestedBy` carries emails and Plex/Jellyfin tokens and
// `mediaInfo` has URLs and rating keys (plan section 6).

const MEDIA_STATUS: Record<number, string> = {
  1: "UNKNOWN",
  2: "PENDING",
  3: "PROCESSING",
  4: "PARTIALLY_AVAILABLE",
  5: "AVAILABLE",
  6: "BLOCKLISTED",
  7: "DELETED",
};

export const REQUEST_STATUS: Record<number, string> = {
  1: "PENDING",
  2: "APPROVED",
  3: "DECLINED",
  4: "FAILED",
  5: "COMPLETED",
};

const SEARCH_RESULTS_MAX = 10;
const SEARCH_TTL = { successTtlMs: 60_000 };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function statusName(value: unknown): string {
  return (typeof value === "number" && MEDIA_STATUS[value]) || "UNKNOWN";
}

function badResponse(what: string): IntegrationError {
  return new IntegrationError("BAD_RESPONSE", `Unexpected Seerr ${what}`);
}

interface SearchRow {
  mediaType: "movie" | "tv";
  tmdbId: number;
  title: string | null;
  year: number | null;
  status: string;
}

async function searchMedia(client: ConnectionClient, query: string) {
  const raw = await get<unknown>(client, {
    path: "/api/v1/search",
    query: { query, page: 1 },
  });
  if (!isRecord(raw) || !Array.isArray(raw.results)) {
    throw badResponse("search results");
  }
  const results: SearchRow[] = [];
  for (const entry of raw.results) {
    if (!isRecord(entry) || typeof entry.id !== "number") continue;
    const mediaType = entry.mediaType;
    if (mediaType !== "movie" && mediaType !== "tv") continue;
    const { title, year } = narrowMediaMeta(mediaType, entry);
    results.push({
      mediaType,
      tmdbId: entry.id,
      title,
      year,
      status: statusName(
        isRecord(entry.mediaInfo) ? entry.mediaInfo.status : undefined,
      ),
    });
    if (results.length === SEARCH_RESULTS_MAX) break;
  }
  return {
    totalResults:
      typeof raw.totalResults === "number" ? raw.totalResults : results.length,
    results,
  };
}

export interface SeerrMediaStatus {
  mediaType: "movie" | "tv";
  tmdbId: number;
  title: string | null;
  year: number | null;
  status: string;
  seasons?: { seasonNumber: number; status: string }[];
}

/**
 * One title's availability, uncached (an agent about to act needs the current
 * state). Exported for the request tool of slice A2, which checks it before it
 * POSTs.
 */
export function readSeerrMediaStatus(
  client: ConnectionClient,
  mediaType: "movie" | "tv",
  tmdbId: number,
): Promise<SeerrMediaStatus> {
  return guardAuth(
    sessionKey(client.connection.id, client.connection.revision),
    async () => {
      const raw = await get<unknown>(client, {
        path: `/api/v1/${mediaType}/${tmdbId}`,
      });
      const { title, year } = narrowMediaMeta(mediaType, raw);
      // `mediaInfo` is absent when Seerr does not know the title yet.
      const info =
        isRecord(raw) && isRecord(raw.mediaInfo) ? raw.mediaInfo : null;
      const result: SeerrMediaStatus = {
        mediaType,
        tmdbId,
        title,
        year,
        status: statusName(info?.status),
      };
      if (mediaType === "tv") {
        result.seasons = (Array.isArray(info?.seasons) ? info.seasons : [])
          .filter(isRecord)
          .filter((season) => typeof season.seasonNumber === "number")
          .map((season) => ({
            seasonNumber: season.seasonNumber as number,
            status: statusName(season.status),
          }));
      }
      return result;
    },
  );
}

const MEDIA_TYPES = ["movie", "tv"] as const;

export const seerrMediaSearchTool = readTool({
  name: "seerr_media_search",
  apps: ["SEERR"],
  description:
    "Search movies and series by title in Seerr. Returns up to 10 matches with TMDB id, year and availability status.",
  fields: { query: z.string().trim().min(1).max(100) },
  async run(client, { query }) {
    const key = `agent:search:${query.toLowerCase()}`;
    return jsonResult(
      await client.cached(key, () => searchMedia(client, query), SEARCH_TTL),
    );
  },
});

export const seerrMediaStatusTool = readTool({
  name: "seerr_media_status",
  apps: ["SEERR"],
  description:
    "Availability of one movie or series in Seerr by TMDB id. For a series it includes the status of each season. Error MEDIA_NOT_FOUND: Seerr has no such title. Error MEDIA_LOOKUP_FAILED: unknown id, or Seerr could not reach TMDB.",
  fields: {
    mediaType: z.enum(MEDIA_TYPES),
    tmdbId: z.number().int().min(1),
  },
  async run(client, { mediaType, tmdbId }) {
    try {
      return jsonResult(await readSeerrMediaStatus(client, mediaType, tmdbId));
    } catch (error) {
      if (error instanceof IntegrationError && error.status === 404) {
        return errorResult({ error: "MEDIA_NOT_FOUND" });
      }
      // Seerr answers an unknown TMDB id with 500, not 404.
      if (error instanceof IntegrationError && error.status === 500) {
        return errorResult({ error: "MEDIA_LOOKUP_FAILED" });
      }
      throw error;
    }
  },
});

export const seerrRequestsListTool = readTool({
  name: "seerr_requests_list",
  apps: ["SEERR"],
  description:
    "The newest media requests in Seerr (up to 10), optionally filtered by state.",
  fields: {
    filter: z.enum(SEERR_REQUEST_FILTERS).optional(),
    sort: z.enum(SEERR_REQUEST_SORTS).optional(),
  },
  async run(client, { filter = "all", sort = "added" }) {
    const page = await loadRequests(client, filter, sort);
    return jsonResult({
      total: page.total,
      // No `requester`: Seerr's display name falls back to the user's email.
      requests: page.rows.map((row) => ({
        id: row.id,
        status: REQUEST_STATUS[row.status] ?? "UNKNOWN",
        mediaType: row.mediaType,
        tmdbId: row.tmdbId,
        is4k: row.is4k,
        requestedAt: row.createdAt,
        mediaStatus:
          row.mediaStatus === null ? null : statusName(row.mediaStatus),
        downloading: row.downloading,
      })),
    });
  },
});
