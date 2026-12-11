// Stable failure vocabulary of the self-hosted app widgets. Dependency-free on
// purpose: the widget error card (a client component) imports the code list to
// localise it, and the server helpers throw the class, so both sides share one
// module without dragging Prisma or undici into the browser bundle.
//
// A code is the contract. The message that travels with it is short English
// for logs and API clients; the UI shows `integrations.errors.<code>` from the
// message catalog instead, so nothing the upstream app said ever reaches the
// screen (it may echo a credential or an internal hostname).

export const INTEGRATION_ERROR_CODES = [
  /** The widget points at a connection that was deleted, or is another app's. */
  "CONNECTION_NOT_FOUND",
  /** DNS failure, refused connection, reset — nothing answered. */
  "UNREACHABLE",
  "TIMEOUT",
  /** The app answered 401/403, or a login was refused. */
  "AUTH_FAILED",
  /** The app answered, but not with what its API documents (status, JSON). */
  "BAD_RESPONSE",
  /** The SSRF policy refuses the address (link-local, metadata, ...). */
  "HOST_BLOCKED",
  /** The TLS certificate could not be verified — see allowInsecureTls. */
  "TLS_ERROR",
  /** Stored credentials cannot be decrypted (CREDENTIAL_ENCRYPTION_KEY). */
  "CREDENTIALS_UNAVAILABLE",
  /**
   * A reverse proxy with SSO (Authentik, Authelia) answered instead of the app:
   * a redirect to another host, or a web page where JSON was expected. Not a
   * wrong API key — the proxy must let this client through (bypass route for
   * /api, or the proxy credential on the connection).
   */
  "SSO_REDIRECT",
] as const;

export type IntegrationErrorCode = (typeof INTEGRATION_ERROR_CODES)[number];

export function isIntegrationErrorCode(
  value: unknown,
): value is IntegrationErrorCode {
  return (
    typeof value === "string" &&
    (INTEGRATION_ERROR_CODES as readonly string[]).includes(value)
  );
}

export class IntegrationError extends Error {
  readonly code: IntegrationErrorCode;
  /** The upstream HTTP status behind the failure, when there was one. */
  readonly status?: number;

  constructor(code: IntegrationErrorCode, message?: string, status?: number) {
    super(message ?? DEFAULT_MESSAGES[code]);
    this.name = "IntegrationError";
    this.code = code;
    this.status = status;
  }
}

const DEFAULT_MESSAGES: Record<IntegrationErrorCode, string> = {
  CONNECTION_NOT_FOUND: "The app connection does not exist",
  UNREACHABLE: "Could not reach the app",
  TIMEOUT: "The app did not answer in time",
  AUTH_FAILED: "The app rejected the credentials",
  BAD_RESPONSE: "The app returned an unexpected response",
  HOST_BLOCKED: "The app address is not allowed",
  TLS_ERROR: "The app's TLS certificate could not be verified",
  CREDENTIALS_UNAVAILABLE: "The stored credentials cannot be decrypted",
  SSO_REDIRECT: "A login page answered instead of the app",
};
