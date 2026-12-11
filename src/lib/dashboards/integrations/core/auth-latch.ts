import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";

// A per-connection "the credentials were rejected" latch. The TTL cache already
// remembers a failed *resource*, but a resolver reads several resources and a
// session login is a separate call: with a wrong password each of them would
// make its own failed attempt, and apps such as qBittorrent (IP ban after 5 bad
// logins) and AdGuard Home (15 minutes after 5 bad attempts) lock the caller
// out. One rejection therefore stops every further call on that connection —
// cached reads and logins alike — until the latch expires, or the connection is
// edited (new revision) or re-tested (`invalidateConnection`).
//
// Keyed `connectionId:revision`, like the cache and the session store.

export const AUTH_LATCH_TTL_MS = 10 * 60_000;

const latches = new Map<string, number>();

export function latchAuthFailure(key: string): void {
  latches.set(key, Date.now() + AUTH_LATCH_TTL_MS);
}

/** Throws AUTH_FAILED without any request while the connection is latched. */
export function assertNotLatched(key: string): void {
  const until = latches.get(key);
  if (until === undefined) return;
  if (until <= Date.now()) {
    latches.delete(key);
    return;
  }
  throw new IntegrationError("AUTH_FAILED");
}

/** Runs `work`; a rejected login latches the connection and rethrows. */
export async function guardAuth<T>(
  key: string,
  work: () => Promise<T>,
): Promise<T> {
  assertNotLatched(key);
  try {
    return await work();
  } catch (error) {
    if (error instanceof IntegrationError && error.code === "AUTH_FAILED") {
      latchAuthFailure(key);
    }
    throw error;
  }
}

export function clearAuthLatches(connectionId: string): void {
  const prefix = `${connectionId}:`;
  for (const key of [...latches.keys()]) {
    if (key.startsWith(prefix)) latches.delete(key);
  }
}

export function clearAllAuthLatches(): void {
  latches.clear();
}
