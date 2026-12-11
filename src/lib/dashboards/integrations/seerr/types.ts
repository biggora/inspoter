// The Seerr widget's payload: what resolve() returns and the tile draws.
// Dependency-free (no server imports) because the client tile and
// src/lib/dashboards/widget-payloads.ts both import it.

/** The cells of `/request/count` the tile can show, in display order. */
export const SEERR_COUNT_FIELDS = [
  "pending",
  "approved",
  "processing",
  "available",
  "completed",
  "declined",
  "total",
  "movie",
  "tv",
] as const;
export type SeerrCountField = (typeof SEERR_COUNT_FIELDS)[number];

/**
 * Seerr's `filter=` values the widget offers. The API has no `declined` filter;
 * `all` includes declined requests.
 */
export const SEERR_REQUEST_FILTERS = [
  "all",
  "pending",
  "unavailable",
  "approved",
  "processing",
  "available",
  "failed",
] as const;
export type SeerrRequestFilter = (typeof SEERR_REQUEST_FILTERS)[number];

export const SEERR_REQUEST_SORTS = ["added", "modified"] as const;
export type SeerrRequestSort = (typeof SEERR_REQUEST_SORTS)[number];

/** One state per request, combining the request's status and its media's. */
export type SeerrBadge =
  | "pending"
  | "declined"
  | "failed"
  | "downloading"
  | "processing"
  | "partial"
  | "available"
  | "approved"
  | "removed"
  | "unknown";

/**
 * `/request/count`. The cells overlap (processing and available are subsets of
 * approved) — never add them up. `completed` is null on Overseerr, which has
 * no such field; the tile then shows `available` in its place.
 */
export interface SeerrCounts {
  total: number;
  movie: number;
  tv: number;
  pending: number;
  approved: number;
  declined: number;
  processing: number;
  available: number;
  completed: number | null;
}

export interface SeerrRequestItem {
  id: number;
  mediaType: "movie" | "tv";
  tmdbId: number;
  /** null while the title lookup is unresolved (the tile says "Movie #id"). */
  title: string | null;
  year: number | null;
  /** TMDB-relative and validated (`/abc123.jpg`); loaded through posterSrc(). */
  posterPath: string | null;
  /** The requester's display name, or null (hidden by config, or unknown). */
  requester: string | null;
  /** ISO timestamp. */
  requestedAt: string;
  is4k: boolean;
  badge: SeerrBadge;
  /** The media's page in Seerr, for the browser. */
  href: string;
}

/** A section the widget shows: its data, or "unavailable" when its call failed. */
export type SeerrSection<T> = T | "unavailable";

export interface SeerrPayload {
  /** null: no count cells selected. */
  counts: SeerrSection<SeerrCounts> | null;
  /** Which count cells to show, in the order chosen. */
  countFields: SeerrCountField[];
  /** null: open issues not shown. */
  openIssues: SeerrSection<number> | null;
  /** null: the request list is switched off. */
  requests: SeerrSection<SeerrRequestItem[]> | null;
  /** How many requests match the filter in Seerr (for "and N more"). */
  requestsTotal: number | null;
  showPosters: boolean;
  /** Seerr's home page, for the browser. */
  appUrl: string;
}

/** TMDB poster sizes the image route serves. */
export const SEERR_POSTER_SIZES = ["w92", "w154", "w185"] as const;
export type SeerrPosterSize = (typeof SEERR_POSTER_SIZES)[number];

/** A TMDB-relative poster path: one file name, no directories, no scheme. */
export const SEERR_POSTER_PATH_PATTERN =
  /^\/[A-Za-z0-9_-]{10,64}\.(?:jpg|jpeg|png|webp)$/;

/**
 * Where the browser loads a poster: Inspoter's own image route, never Seerr
 * and never TMDB directly (src/app/api/integrations/seerr/poster/...).
 */
export function posterSrc(
  posterPath: string,
  size: SeerrPosterSize = "w92",
): string {
  return `/api/integrations/seerr/poster/${size}/${posterPath.replace(/^\//, "")}`;
}
