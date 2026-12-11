import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";

/** What a successful "Test connection" learned about the app. */
export interface ProbeResult {
  /** The app's reported version, when its API exposes one. */
  version: string | null;
  /** True when an authenticated call succeeded; false when only the address
   *  was shown to answer (the placeholder probe). */
  authVerified: boolean;
}

/**
 * The generic reachability check the placeholder probes use: GET the base URL
 * and accept any answer below 500. It proves the address, the TLS policy and
 * the SSRF policy — not the credentials. A real per-app probe replaces it.
 */
export async function probeReachability(
  client: ConnectionClient,
): Promise<ProbeResult> {
  await client.request({
    path: "/",
    timeoutMs: 5_000,
    acceptStatus: (status) => status < 500,
  });
  return { version: null, authVerified: false };
}
