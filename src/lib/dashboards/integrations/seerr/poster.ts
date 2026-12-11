import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import { createTtlCache } from "@/lib/dashboards/ttl-cache";
import { integrationFetch } from "@/lib/net/integration-fetch";
import {
  SEERR_POSTER_PATH_PATTERN,
  SEERR_POSTER_SIZES,
  type SeerrPosterSize,
} from "@/lib/dashboards/integrations/seerr/types";

// Server side of the Seerr tile's posters. The browser asks Inspoter
// (/api/integrations/seerr/poster/<size>/<file>), and Inspoter fetches the
// image from TMDB's fixed image host. The host is a constant and the path is
// one validated file name, so there is nothing for a caller to point
// elsewhere; the Seerr host itself is never contacted for images, and no
// viewer's browser talks to TMDB.

const TMDB_IMAGE_BASE = "https://image.tmdb.org";
/** A w185 poster is ~16 KB; anything near this is not a poster. */
const MAX_POSTER_BYTES = 512 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export interface Poster {
  bytes: Buffer;
  contentType: string;
}

/** Poster files are content-addressed, so a day in memory is safe. A miss
 *  (404) is remembered too; failures only briefly. */
const cache = createTtlCache<Poster | null>({
  successTtlMs: 24 * 60 * 60_000,
  errorTtlMs: 60_000,
  cacheError: (error): error is IntegrationError =>
    error instanceof IntegrationError,
  maxEntries: 300,
});

export function isPosterSize(value: string): value is SeerrPosterSize {
  return (SEERR_POSTER_SIZES as readonly string[]).includes(value);
}

/** `file` as the route receives it: one name, no leading slash. */
export function isPosterFile(file: string): boolean {
  return SEERR_POSTER_PATH_PATTERN.test(`/${file}`);
}

/**
 * The poster's bytes, or null when TMDB has no such file. Throws
 * IntegrationError when TMDB cannot be read or answers with something that is
 * not an image. Callers validate `size` and `file` first.
 */
export function loadPoster(
  size: SeerrPosterSize,
  file: string,
): Promise<Poster | null> {
  return cache.get(`${size}/${file}`, async () => {
    const response = await integrationFetch({
      baseUrl: TMDB_IMAGE_BASE,
      path: `/t/p/${size}/${file}`,
      headers: { Accept: "image/*" },
      timeoutMs: 5_000,
      maxBytes: MAX_POSTER_BYTES,
      // A public host: a DNS answer pointing into the LAN is refused.
      blockPrivate: true,
      acceptStatus: (status) => status === 200 || status === 404,
    });
    if (response.status === 404) return null;
    const contentType = (response.headers.get("content-type") ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    if (!ALLOWED_TYPES.has(contentType)) {
      throw new IntegrationError(
        "BAD_RESPONSE",
        "TMDB did not return an image",
      );
    }
    return { bytes: response.bytes, contentType };
  });
}

/** Exposed for tests — the cache is process-global. */
export function clearPosterCache(): void {
  cache.clear();
}
