import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import type { ConnectionSecret } from "@/lib/dashboards/integrations/core/meta";
import type { ProbeResult } from "@/lib/dashboards/integrations/core/probe";

// The MySpeed API client: every call the widget and the "Test connection"
// button make. Server-only. Read-only: nothing here runs, pauses or deletes a
// test. Contract: MySpeed 1.0.9, tolerating the `development` builds.

/** A test row as `GET /api/speedtests` lists it, narrowed to what we read. */
export interface MyspeedRawTest {
  id?: unknown;
  ping?: unknown;
  download?: unknown;
  upload?: unknown;
  /** Present (a message) only when the test failed. */
  error?: unknown;
  created?: unknown;
}

export interface MyspeedStatus {
  paused: boolean;
  running: boolean;
}

/** Rows read per refresh: 30 days of hourly tests with headroom. */
export const MYSPEED_ROW_LIMIT = 1000;
/** Tests run on a schedule minutes to hours apart: no need to read more often. */
const TESTS_TTL_MS = 5 * 60_000;
/** A build without the status route is not asked on every poll either. */
const STATUS_TTL_MS = 2 * 60_000;

/**
 * MySpeed's optional password. 1.0.9 reads the `password` header; newer builds
 * also read `x-password`, URI-encoded. `password` is only sent when it is a
 * valid header value (Latin-1), so a non-Latin-1 password cannot make the
 * request itself throw.
 */
export function myspeedAuthHeaders(
  secret: ConnectionSecret,
): Record<string, string> {
  const password = secret.password;
  if (!password) return {};
  const headers: Record<string, string> = {
    "x-password": encodeURIComponent(password),
  };
  // Visible Latin-1 only: no control characters, nothing above U+00FF.
  if (/^[\x20-\x7e\xa0-\xff]*$/.test(password)) headers.password = password;
  return headers;
}

function listTests(client: ConnectionClient, limit: number) {
  return client.json<unknown>({
    path: "/api/speedtests",
    // 1.0.9 applies `limit` first, then `hours`; dev ignores `hours`.
    query: { hours: 720, limit },
    headers: myspeedAuthHeaders(client.connection.secret),
  });
}

function asTests(body: unknown): MyspeedRawTest[] {
  if (!Array.isArray(body)) {
    throw new IntegrationError("BAD_RESPONSE", "speedtests is not a list");
  }
  return body.filter(
    (row): row is MyspeedRawTest => typeof row === "object" && row !== null,
  );
}

/** Up to 1000 newest tests of the last 30 days, shared by every widget. */
export function fetchTests(
  client: ConnectionClient,
): Promise<MyspeedRawTest[]> {
  return client.cached(
    "speedtests",
    async () => asTests(await listTests(client, MYSPEED_ROW_LIMIT)),
    { successTtlMs: TESTS_TTL_MS },
  );
}

/**
 * The paused / running flags (`GET /api/speedtests/status`). Optional: any
 * failure — a build without the route included — yields null and never fails
 * the widget. Errors are swallowed inside the cached loader, so a 401 here (a
 * build that guards the route harder than the list) cannot latch the
 * connection and take the whole tile down.
 */
export function fetchStatus(
  client: ConnectionClient,
): Promise<MyspeedStatus | null> {
  return client.cached(
    "status",
    async () => {
      try {
        const body = await client.json<unknown>({
          path: "/api/speedtests/status",
          headers: myspeedAuthHeaders(client.connection.secret),
        });
        if (typeof body !== "object" || body === null) return null;
        const { paused, running } = body as Record<string, unknown>;
        if (typeof paused !== "boolean" || typeof running !== "boolean") {
          return null;
        }
        return { paused, running };
      } catch {
        return null;
      }
    },
    { successTtlMs: STATUS_TTL_MS },
  );
}

/**
 * The connection test: one read of the newest test. `/api/info/version` is not
 * used — it needs the full password and calls GitHub on every request — so the
 * version stays unknown. With MySpeed's "read" password level a wrong password
 * still reads, so this proves the address, the proxy credential and read
 * access, which is all the widget needs.
 */
export async function probe(client: ConnectionClient): Promise<ProbeResult> {
  asTests(await listTests(client, 1));
  return { version: null, authVerified: true };
}
