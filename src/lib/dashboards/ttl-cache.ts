// A TTL cache with in-flight de-duplication, shared by everything on a
// dashboard that fetches from outside: the feed widgets (feeds/cache.ts) and the
// self-hosted app widgets (integrations/core/client.ts).
//
// A dashboard polls every minute and several widgets (or several browsers) may
// ask for the same upstream resource, so one request serves them all. Failures
// are cached too, for a shorter time — a host that is down should not be
// hammered once a minute by every open dashboard, but should be retried soon
// after it recovers. Only errors `cacheError` accepts are remembered; anything
// else is a bug and should surface every time.
//
// Per-process and non-persistent: losing it on restart costs one request per
// resource.

/** A safety bound, not a tuning knob: an operator can add many widgets. */
const DEFAULT_MAX_ENTRIES = 200;

type Entry<T> =
  | { ok: true; value: T; expiresAt: number }
  | { ok: false; error: Error; expiresAt: number };

export interface TtlOverride {
  successTtlMs?: number;
  errorTtlMs?: number;
}

export interface TtlCache<T> {
  /** `ttl` overrides the cache defaults for this one entry. */
  get(key: string, load: () => Promise<T>, ttl?: TtlOverride): Promise<T>;
  /** Drops every entry (and in-flight request) whose key starts with `prefix`. */
  deletePrefix(prefix: string): void;
  clear(): void;
}

export interface TtlCacheOptions {
  successTtlMs: number;
  errorTtlMs: number;
  /** Optional per-error freshness (e.g. remember a rejected login for longer). */
  errorTtlFor?: (error: Error) => number | undefined;
  /** Whether a failed load is remembered; others are rethrown uncached. */
  cacheError: (error: unknown) => error is Error;
  maxEntries?: number;
}

export function createTtlCache<T>({
  successTtlMs,
  errorTtlMs,
  errorTtlFor,
  cacheError,
  maxEntries = DEFAULT_MAX_ENTRIES,
}: TtlCacheOptions): TtlCache<T> {
  const entries = new Map<string, Entry<T>>();
  const inFlight = new Map<string, Promise<T>>();

  function remember(key: string, entry: Entry<T>): void {
    entries.set(key, entry);
    if (entries.size <= maxEntries) return;
    const now = Date.now();
    for (const [k, e] of entries) if (e.expiresAt <= now) entries.delete(k);
    // Map iterates in insertion order, so the first key is the oldest.
    while (entries.size > maxEntries) {
      entries.delete(entries.keys().next().value as string);
    }
  }

  return {
    async get(key, load, ttl) {
      const hit = entries.get(key);
      if (hit && hit.expiresAt > Date.now()) {
        if (hit.ok) return hit.value;
        throw hit.error;
      }

      const pending = inFlight.get(key);
      if (pending) return pending;

      const request = load()
        .then(
          (value) => {
            remember(key, {
              ok: true,
              value,
              expiresAt: Date.now() + (ttl?.successTtlMs ?? successTtlMs),
            });
            return value;
          },
          (error: unknown) => {
            if (cacheError(error)) {
              remember(key, {
                ok: false,
                error,
                expiresAt:
                  Date.now() +
                  (ttl?.errorTtlMs ?? errorTtlFor?.(error) ?? errorTtlMs),
              });
            }
            throw error;
          },
        )
        .finally(() => {
          // A request superseded by deletePrefix() must not evict its successor.
          if (inFlight.get(key) === request) inFlight.delete(key);
        });
      inFlight.set(key, request);
      return request;
    },
    deletePrefix(prefix) {
      for (const key of [...entries.keys()]) {
        if (key.startsWith(prefix)) entries.delete(key);
      }
      for (const key of [...inFlight.keys()]) {
        if (key.startsWith(prefix)) inFlight.delete(key);
      }
    },
    clear() {
      entries.clear();
      inFlight.clear();
    },
  };
}
