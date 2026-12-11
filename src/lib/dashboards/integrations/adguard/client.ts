import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import {
  probeReachability,
  type ProbeResult,
} from "@/lib/dashboards/integrations/core/probe";

// The AdGuard Home API client: every call the widget and the "Test connection"
// button make. Server-only.

/**
 * The connection test. PLACEHOLDER: only proves the address answers
 * (`authVerified: false`). Replace with one authenticated, cheap call that
 * proves the credentials and returns the app version, e.g.
 * `{ version, authVerified: true }`. Throw IntegrationError on failure.
 */
export async function probe(client: ConnectionClient): Promise<ProbeResult> {
  return probeReachability(client);
}
