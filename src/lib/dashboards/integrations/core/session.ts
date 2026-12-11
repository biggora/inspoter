// Per-connection session store. Some apps hand out a session instead of taking
// a static key: qBittorrent's login returns an SID cookie that every later call
// must carry. Logging in on every poll would hammer the app (and trip its
// ban-after-failures guard), so the cookie is kept here, per connection, in
// process memory — never persisted, lost on restart at the cost of one login.
//
// Keyed by connection id *and* revision (its updatedAt), so editing a
// connection's address or credentials starts a fresh session without anyone
// having to remember to invalidate.

import {
  assertNotLatched,
  guardAuth,
} from "@/lib/dashboards/integrations/core/auth-latch";

interface StoredSession {
  value: string;
  expiresAt: number;
}

const sessions = new Map<string, StoredSession>();
const logins = new Map<string, Promise<string>>();

export interface SessionHandle {
  /** The live session value, or null when there is none or it expired. */
  get(): string | null;
  set(value: string, ttlMs: number): void;
  clear(): void;
  /**
   * The live session, logging in first when there is none. Concurrent callers
   * share one `login()`, so a dashboard with three qBittorrent widgets signs in
   * once.
   */
  ensure(login: () => Promise<string>, ttlMs: number): Promise<string>;
}

export function sessionKey(connectionId: string, revision: number): string {
  return `${connectionId}:${revision}`;
}

export function createSessionHandle(key: string): SessionHandle {
  function get(): string | null {
    const session = sessions.get(key);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
      sessions.delete(key);
      return null;
    }
    return session.value;
  }

  return {
    get,
    set(value, ttlMs) {
      sessions.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
    clear() {
      sessions.delete(key);
    },
    async ensure(login, ttlMs) {
      const live = get();
      if (live !== null) return live;
      // A login the app already refused is not repeated: it would count toward
      // the app's ban threshold.
      assertNotLatched(key);
      const pending = logins.get(key);
      if (pending) return pending;
      const attempt = guardAuth(key, login)
        .then((value) => {
          sessions.set(key, { value, expiresAt: Date.now() + ttlMs });
          return value;
        })
        .finally(() => {
          logins.delete(key);
        });
      logins.set(key, attempt);
      return attempt;
    },
  };
}

/** Forgets every session of a connection (deleted, or its secret replaced). */
export function clearConnectionSessions(connectionId: string): void {
  const prefix = `${connectionId}:`;
  for (const key of [...sessions.keys()]) {
    if (key.startsWith(prefix)) sessions.delete(key);
  }
  for (const key of [...logins.keys()]) {
    if (key.startsWith(prefix)) logins.delete(key);
  }
}

/** Exposed for tests — the store is process-global and would leak between them. */
export function clearAllSessions(): void {
  sessions.clear();
  logins.clear();
}
