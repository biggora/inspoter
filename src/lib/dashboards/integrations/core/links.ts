import type { ResolvedConnection } from "@/lib/dashboards/integrations/core/client";

/**
 * A link a person's browser can open: the connection's public address when it
 * has one, else the address the server uses, plus `path`. The payload carries
 * this string; the tile renders it as an `<a target="_blank" rel="noreferrer">`.
 * Never put the result of `client.request` URLs or anything with a credential in
 * a payload — only this.
 */
export function appLink(
  connection: Pick<ResolvedConnection, "baseUrl" | "publicUrl">,
  path = "",
): string {
  const base = (connection.publicUrl ?? connection.baseUrl).replace(/\/+$/, "");
  return path ? `${base}/${path.replace(/^\/+/, "")}` : base;
}
