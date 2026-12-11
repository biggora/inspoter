import type { ConnectionSecret } from "@/lib/dashboards/integrations/core/meta";

// Header builders for the authentication schemes the supported apps use. A
// per-app client composes them into its requests; none of them is applied
// automatically, because which header an app wants is part of its API.

/** `X-Api-Key: <key>` — Radarr, Sonarr, Lidarr, Prowlarr, Seerr. */
export function apiKeyHeaders(
  secret: ConnectionSecret,
  headerName = "X-Api-Key",
): Record<string, string> {
  return secret.apiKey ? { [headerName]: secret.apiKey } : {};
}

/** HTTP Basic auth from username + password — AdGuard Home. */
export function basicAuthHeaders(
  secret: ConnectionSecret,
): Record<string, string> {
  if (!secret.username && !secret.password) return {};
  const token = Buffer.from(
    `${secret.username ?? ""}:${secret.password ?? ""}`,
    "utf8",
  ).toString("base64");
  return { Authorization: `Basic ${token}` };
}

/**
 * `Authorization` for the proxy in front of the app, from the connection's
 * optional proxy credential. The connection client adds it to every request;
 * a header a per-app client sets itself (AdGuard's Basic auth) takes its place.
 */
export function proxyAuthHeaders(
  secret: ConnectionSecret,
): Record<string, string> {
  if (secret.proxyToken) {
    return { Authorization: `Bearer ${secret.proxyToken}` };
  }
  if (secret.proxyUsername || secret.proxyPassword) {
    const token = Buffer.from(
      `${secret.proxyUsername ?? ""}:${secret.proxyPassword ?? ""}`,
      "utf8",
    ).toString("base64");
    return { Authorization: `Basic ${token}` };
  }
  return {};
}

/** `Cookie: <name>=<value>` from a stored session value. */
export function cookieHeaders(
  name: string,
  value: string,
): Record<string, string> {
  return { Cookie: `${name}=${value}` };
}

/**
 * The value of one cookie out of a response's Set-Cookie headers, or null.
 * Attributes (Path, HttpOnly, ...) are ignored.
 */
export function readSetCookie(
  setCookies: readonly string[],
  name: string,
): string | null {
  for (const header of setCookies) {
    const [pair] = header.split(";");
    const index = pair.indexOf("=");
    if (index > 0 && pair.slice(0, index).trim() === name) {
      return pair.slice(index + 1).trim();
    }
  }
  return null;
}
