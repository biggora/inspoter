import { createTtlCache, type TtlCache } from "@/lib/dashboards/ttl-cache";
import { FeedUnavailableError } from "@/lib/net/feed-fetch";

// The in-process cache both feed widgets share: a TTL per outcome, plus
// in-flight de-duplication (see src/lib/dashboards/ttl-cache.ts for the
// mechanics). Only FeedUnavailableError is cached; anything else is a bug and
// should surface every time.

export type FeedCache<T> = Pick<TtlCache<T>, "get" | "clear">;

export function createFeedCache<T>(
  successTtlMs: number,
  errorTtlMs: number,
): FeedCache<T> {
  return createTtlCache<T>({
    successTtlMs,
    errorTtlMs,
    cacheError: (error): error is FeedUnavailableError =>
      error instanceof FeedUnavailableError,
  });
}
