import type { AppIntegration } from "@/generated/prisma/client";

// Client-safe description of one supported app: what the settings form and the
// widget picker need to know without touching the network layer. Each app
// declares its own in integrations/<app>/meta.ts; integrations/meta.ts gathers
// them. Nothing here imports server code.

/**
 * How the app authenticates, which decides the fields of the connection form
 * and which parts of the encrypted blob are filled:
 *   apiKey            -> { apiKey }                 (X-Api-Key, Bearer, ...)
 *   usernamePassword  -> { username, password }     (Basic auth, login form)
 *   password          -> { password }               (a single shared password)
 */
export type AppAuthKind = "apiKey" | "usernamePassword" | "password";

export interface AppWidgetSize {
  w: number;
  h: number;
}

export interface AppMeta {
  app: AppIntegration;
  /** The product's own name, shown untranslated. */
  label: string;
  /** Remix icon class, used in the picker, the tile header and the list. */
  icon: string;
  auth: AppAuthKind;
  /**
   * True when the app's own credential is sent as the `Authorization` header
   * (AdGuard Home's Basic auth). The optional proxy credential uses that header
   * too, so such an app cannot have both: the connection form rejects the
   * combination instead of letting one silently overwrite the other.
   */
  usesAuthorizationHeader?: boolean;
  /** True when the app can run unauthenticated (the credentials may be empty). */
  authOptional: boolean;
  /** Placeholder for the base URL field. */
  exampleUrl: string;
  /**
   * False while the app only has its placeholder widget: the kind is hidden
   * from the widget picker. The per-app session flips it to true in the same
   * change that makes the widget real.
   */
  implemented: boolean;
  defaultSize: AppWidgetSize;
  minSize: AppWidgetSize;
}

/** The secret half of a connection, as stored (encrypted) and as decrypted. */
export interface ConnectionSecret {
  apiKey?: string;
  username?: string;
  password?: string;
  /**
   * Optional credential for a reverse proxy / SSO gateway in front of the app
   * (Authentik, Authelia, Traefik basic auth), sent as `Authorization` on every
   * request — kept apart from the app's own credential, which an arr app sends
   * as X-Api-Key. A bearer token wins over a username + password pair.
   */
  proxyUsername?: string;
  proxyPassword?: string;
  proxyToken?: string;
}
