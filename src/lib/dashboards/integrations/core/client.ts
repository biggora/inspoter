import type { AppIntegration } from "@/generated/prisma/client";
import { createTtlCache, type TtlOverride } from "@/lib/dashboards/ttl-cache";
import { proxyAuthHeaders } from "@/lib/dashboards/integrations/core/auth";
import {
  clearAllAuthLatches,
  clearAuthLatches,
  guardAuth,
} from "@/lib/dashboards/integrations/core/auth-latch";
import {
  IntegrationError,
  type IntegrationErrorCode,
} from "@/lib/dashboards/integrations/core/errors";
import type { ConnectionSecret } from "@/lib/dashboards/integrations/core/meta";
import {
  clearAllSessions,
  clearConnectionSessions,
  createSessionHandle,
  sessionKey,
  type SessionHandle,
} from "@/lib/dashboards/integrations/core/session";
import {
  integrationFetch,
  type IntegrationRequest,
  type IntegrationResponse,
} from "@/lib/net/integration-fetch";

// The object every per-app client and resolver works with: one connection, its
// decrypted secret, an HTTP method that already knows the base URL and the TLS
// policy, a per-connection TTL cache and a per-connection session store.
//
// Several widgets (or several browsers) pointing at one connection must cost
// one upstream call per TTL, so anything a resolver reads goes through
// `cached()`: concurrent callers share one in-flight request and later ones
// share its result. Failures are cached briefly too, so a down app is not
// hammered by every open dashboard.

/** A connection with its secret decrypted — server-side only, never serialised. */
export interface ResolvedConnection {
  id: string;
  workspaceId: string;
  app: AppIntegration;
  label: string;
  baseUrl: string;
  /** Browser-facing address, when it differs from `baseUrl`. */
  publicUrl: string | null;
  allowInsecureTls: boolean;
  /** `updatedAt` in ms: cache and session keys include it, so an edit starts clean. */
  revision: number;
  secret: ConnectionSecret;
}

export type ClientRequest = Omit<
  IntegrationRequest,
  "baseUrl" | "allowInsecureTls"
>;

export interface ConnectionClient {
  readonly connection: ResolvedConnection;
  /** One HTTP exchange against the connection's base URL. Not cached. */
  request(request: ClientRequest): Promise<IntegrationResponse>;
  /** `request()` + JSON parse, for the common GET-a-JSON-document case. */
  json<T = unknown>(request: ClientRequest): Promise<T>;
  /**
   * Memoises `load` under `resource` (any stable string: "queue", "stats:24h")
   * for this connection. Same resource, same TTL window, one upstream call.
   */
  cached<T>(
    resource: string,
    load: () => Promise<T>,
    ttl?: TtlOverride,
  ): Promise<T>;
  readonly session: SessionHandle;
}

/** Default freshness. A dashboard polls every minute, so 20 s keeps a single
 *  poll from ever hitting the app twice while staying visibly live. */
export const DEFAULT_SUCCESS_TTL_MS = 20_000;
export const DEFAULT_ERROR_TTL_MS = 10_000;

/**
 * How long a failure is remembered, by code. A rejected login is remembered
 * for long: qBittorrent and AdGuard Home ban the caller's IP after a handful of
 * bad attempts, so retrying every minute would turn one typo into a lockout.
 * Editing or re-testing the connection starts clean (new revision, cache
 * invalidated), so the long window never outlives the fix.
 */
export const ERROR_TTL_MS: Partial<Record<IntegrationErrorCode, number>> = {
  AUTH_FAILED: 10 * 60_000,
  CREDENTIALS_UNAVAILABLE: 60_000,
  HOST_BLOCKED: 60_000,
  TLS_ERROR: 60_000,
  SSO_REDIRECT: 60_000,
};

const cache = createTtlCache<unknown>({
  successTtlMs: DEFAULT_SUCCESS_TTL_MS,
  errorTtlMs: DEFAULT_ERROR_TTL_MS,
  errorTtlFor: (error) =>
    error instanceof IntegrationError ? ERROR_TTL_MS[error.code] : undefined,
  cacheError: (error): error is IntegrationError =>
    error instanceof IntegrationError,
});

export function createConnectionClient(
  connection: ResolvedConnection,
): ConnectionClient {
  const latchKey = sessionKey(connection.id, connection.revision);
  const request = (req: ClientRequest) =>
    integrationFetch({
      ...req,
      headers: { ...proxyAuthHeaders(connection.secret), ...req.headers },
      baseUrl: connection.baseUrl,
      allowInsecureTls: connection.allowInsecureTls,
    });

  return {
    connection,
    request,
    async json<T>(req: ClientRequest) {
      return (await request(req)).json<T>();
    },
    cached<T>(resource: string, load: () => Promise<T>, ttl?: TtlOverride) {
      // A rejected login anywhere on this connection stops every read of it.
      return guardAuth(latchKey, () =>
        cache.get(`${latchKey}:${resource}`, load, ttl),
      ) as Promise<T>;
    },
    session: createSessionHandle(latchKey),
  };
}

/** Drops a connection's cached responses and sessions (deleted or re-keyed). */
export function invalidateConnection(connectionId: string): void {
  cache.deletePrefix(`${connectionId}:`);
  clearConnectionSessions(connectionId);
  clearAuthLatches(connectionId);
}

/**
 * Drops only a connection's cached responses. Unlike `invalidateConnection` it
 * leaves sessions and auth latches alone: it is for "the app's data just
 * changed" (an agent wrote to it), not "the connection was edited".
 */
export function invalidateConnectionCache(connectionId: string): void {
  cache.deletePrefix(`${connectionId}:`);
}

/** Exposed for tests — the cache and session store are process-global. */
export function clearIntegrationState(): void {
  cache.clear();
  clearAllSessions();
  clearAllAuthLatches();
}
