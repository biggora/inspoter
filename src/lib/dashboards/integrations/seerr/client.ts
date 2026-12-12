import { apiKeyHeaders } from "@/lib/dashboards/integrations/core/auth";
import type {
  ClientRequest,
  ConnectionClient,
} from "@/lib/dashboards/integrations/core/client";
import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import type { ProbeResult } from "@/lib/dashboards/integrations/core/probe";
import {
  SEERR_POSTER_PATH_PATTERN,
  type SeerrCounts,
  type SeerrRequestFilter,
  type SeerrRequestSort,
} from "@/lib/dashboards/integrations/seerr/types";

// The Seerr API client: every call the widget and the "Test connection"
// button make. Server-only.
//
// Seerr's API key is an administrator key (it signs in as user 1), so this
// client only ever GETs, only these paths, and never sends `X-API-User`.
// Overseerr 1.35 and pre-merge Jellyseerr answer the same paths; the one
// difference the widget meets (`completed` missing from /request/count) is
// handled in narrowCounts().
//
// Upstream documents are narrowed here, field by field: `requestedBy` is a
// full user object (email, Plex/Jellyfin tokens) and /movie/{id} is ~117 KB of
// credits and related titles — nothing but the fields below leaves this file.

const LIVE_TTL = { successTtlMs: 30_000 };
/** The list, counts and issues answer in well under a second; 5 s plus the
 *  title budget (resolver.ts) stays inside the 12 s widget deadline. */
const LIVE_TIMEOUT_MS = 5_000;
/** Titles and posters do not change; a failed lookup is retried after 10 min
 *  (an unknown TMDB id answers 500, which must not cost a call every poll). */
const META_TTL = { successTtlMs: 24 * 60 * 60_000, errorTtlMs: 10 * 60_000 };
/** Enough for every widget on the connection: their `limit` is at most 10. */
export const REQUEST_PAGE_SIZE = 10;

export function get<T>(
  client: ConnectionClient,
  request: ClientRequest,
): Promise<T> {
  return client.json<T>({
    ...request,
    method: "GET",
    headers: apiKeyHeaders(client.connection.secret),
  });
}

function badResponse(what: string): IntegrationError {
  return new IntegrationError("BAD_RESPONSE", `Unexpected Seerr ${what}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw badResponse(what);
  }
  return value;
}

/**
 * The connection test: `/auth/me` is authenticated (a wrong key is 403), while
 * `/status` is public and only supplies the version.
 */
export async function probe(client: ConnectionClient): Promise<ProbeResult> {
  const [me, status] = await Promise.all([
    get<unknown>(client, { path: "/api/v1/auth/me" }),
    get<unknown>(client, {
      path: "/api/v1/status",
      query: { checkUpdateAvailable: false },
    }),
  ]);
  if (!isRecord(me) || typeof me.id !== "number") throw badResponse("user");
  const version =
    isRecord(status) && typeof status.version === "string"
      ? status.version
      : null;
  return { version, authVerified: true };
}

export function narrowCounts(raw: unknown): SeerrCounts {
  if (!isRecord(raw)) throw badResponse("request counts");
  const field = (name: string) => count(raw[name], "request counts");
  return {
    total: field("total"),
    movie: field("movie"),
    tv: field("tv"),
    pending: field("pending"),
    approved: field("approved"),
    declined: field("declined"),
    processing: field("processing"),
    available: field("available"),
    completed: raw.completed === undefined ? null : field("completed"),
  };
}

export function loadRequestCounts(
  client: ConnectionClient,
): Promise<SeerrCounts> {
  return client.cached(
    "request-count",
    async () =>
      narrowCounts(
        await get<unknown>(client, { path: "/api/v1/request/count" }),
      ),
    LIVE_TTL,
  );
}

export function loadOpenIssues(client: ConnectionClient): Promise<number> {
  return client.cached(
    "issue-count",
    async () => {
      const raw = await get<unknown>(client, {
        path: "/api/v1/issue/count",
        timeoutMs: LIVE_TIMEOUT_MS,
      });
      if (!isRecord(raw)) throw badResponse("issue counts");
      return count(raw.open, "issue counts");
    },
    LIVE_TTL,
  );
}

/** A request, as much of it as the tile uses. */
export interface SeerrRequestRow {
  id: number;
  /** MediaRequestStatus: 1 pending, 2 approved, 3 declined, 4 failed, 5 completed. */
  status: number;
  mediaType: "movie" | "tv";
  tmdbId: number;
  is4k: boolean;
  createdAt: string;
  requester: string | null;
  /** MediaStatus of the requested quality (status4k for a 4K request). */
  mediaStatus: number | null;
  /** Sonarr/Radarr report a download in progress for the requested quality. */
  downloading: boolean;
}

export interface SeerrRequestPage {
  total: number;
  rows: SeerrRequestRow[];
}

function narrowRequest(raw: unknown): SeerrRequestRow | null {
  if (!isRecord(raw) || !isRecord(raw.media)) return null;
  const media = raw.media;
  const mediaType = raw.type ?? media.mediaType;
  if (
    typeof raw.id !== "number" ||
    typeof raw.status !== "number" ||
    typeof media.tmdbId !== "number" ||
    (mediaType !== "movie" && mediaType !== "tv")
  ) {
    return null;
  }
  const is4k = raw.is4k === true;
  const statusOf = is4k ? (media.status4k ?? media.status) : media.status;
  const downloads = is4k ? media.downloadStatus4k : media.downloadStatus;
  const requestedBy = isRecord(raw.requestedBy) ? raw.requestedBy : null;
  const displayName = requestedBy?.displayName;
  return {
    id: raw.id,
    status: raw.status,
    mediaType,
    tmdbId: media.tmdbId,
    is4k,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : "",
    requester:
      typeof displayName === "string" && displayName.trim() !== ""
        ? displayName.trim()
        : null,
    mediaStatus: typeof statusOf === "number" ? statusOf : null,
    downloading: Array.isArray(downloads) && downloads.length > 0,
  };
}

export function narrowRequestPage(raw: unknown): SeerrRequestPage {
  if (!isRecord(raw) || !Array.isArray(raw.results)) {
    throw badResponse("request list");
  }
  const pageInfo = isRecord(raw.pageInfo) ? raw.pageInfo : {};
  const rows = raw.results
    .map(narrowRequest)
    .filter((row): row is SeerrRequestRow => row !== null);
  return {
    total:
      typeof pageInfo.results === "number" ? pageInfo.results : rows.length,
    rows,
  };
}

/**
 * The newest requests for one filter and sort. `sortDirection` and `mediaType`
 * are not sent: Overseerr's API does not know them and their defaults are
 * what the widget wants. One page of 10 serves every widget's `limit`.
 */
export function loadRequests(
  client: ConnectionClient,
  filter: SeerrRequestFilter,
  sort: SeerrRequestSort,
): Promise<SeerrRequestPage> {
  return client.cached(
    `requests:${filter}:${sort}`,
    async () =>
      narrowRequestPage(
        await get<unknown>(client, {
          path: "/api/v1/request",
          query: { take: REQUEST_PAGE_SIZE, skip: 0, sort, filter },
          timeoutMs: LIVE_TIMEOUT_MS,
        }),
      ),
    LIVE_TTL,
  );
}

export interface SeerrMediaMeta {
  title: string | null;
  year: number | null;
  posterPath: string | null;
}

/** A TMDB-relative poster path, or null for anything else (URLs, `..`, SVG). */
export function safePosterPath(value: unknown): string | null {
  return typeof value === "string" && SEERR_POSTER_PATH_PATTERN.test(value)
    ? value
    : null;
}

function yearOf(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-/.exec(value);
  return match ? Number(match[1]) : null;
}

export function narrowMediaMeta(
  mediaType: "movie" | "tv",
  raw: unknown,
): SeerrMediaMeta {
  if (!isRecord(raw)) throw badResponse("media details");
  const title = mediaType === "movie" ? raw.title : raw.name;
  return {
    title:
      typeof title === "string" && title.trim() !== "" ? title.trim() : null,
    year: yearOf(mediaType === "movie" ? raw.releaseDate : raw.firstAirDate),
    posterPath: safePosterPath(raw.posterPath),
  };
}

/**
 * Title, year and poster of one movie or series. Keyed by type *and* id: the
 * same number names different titles in TMDB's movie and TV namespaces.
 */
export function loadMediaMeta(
  client: ConnectionClient,
  mediaType: "movie" | "tv",
  tmdbId: number,
): Promise<SeerrMediaMeta> {
  return client.cached(
    `meta:${mediaType}:${tmdbId}`,
    async () =>
      narrowMediaMeta(
        mediaType,
        await get<unknown>(client, { path: `/api/v1/${mediaType}/${tmdbId}` }),
      ),
    META_TTL,
  );
}
