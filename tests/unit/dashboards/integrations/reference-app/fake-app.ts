import { z } from "zod";
import { apiKeyHeaders } from "@/lib/dashboards/integrations/core/auth";
import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import { integrationConfigSchema } from "@/lib/dashboards/integrations/core/config";
import type { ProbeResult } from "@/lib/dashboards/integrations/core/probe";

// The reference implementation of one per-app module, written against the
// foundation exactly as a real app (say Radarr) would be — but for a made-up
// "queue" API, so the test can drive it with a mocked fetch. A per-app session
// copies this shape into src/lib/dashboards/integrations/<app>/:
//
//   schema.ts    <- fakeConfigSchema
//   types.ts     <- FakePayload
//   client.ts    <- probe() and the typed API calls
//   resolver.ts  <- resolve()
//
// Rules the shape follows:
//   - the resolver gets only `(client, config)`: no workspace, no database;
//   - every upstream read goes through `client.cached(resource, ...)`, so
//     several widgets on one connection cost one request per TTL;
//   - the app's API types are narrowed here, once, and the payload carries only
//     what the tile draws (never the raw upstream document, never a secret);
//   - failures are IntegrationError thrown by `client.json` — no try/catch.

export const fakeConfigSchema = integrationConfigSchema({
  limit: z.number().int().min(1).max(20).default(5),
});
export type FakeConfig = z.infer<typeof fakeConfigSchema>;

export interface FakePayload {
  total: number;
  items: { id: number; title: string; progress: number }[];
}

interface UpstreamQueue {
  totalRecords: number;
  records: { id: number; title: string; size: number; sizeleft: number }[];
}

/** One call the whole connection shares; the limit is applied per widget. */
function loadQueue(client: ConnectionClient): Promise<UpstreamQueue> {
  return client.cached("queue", () =>
    client.json<UpstreamQueue>({
      path: "/api/v3/queue",
      query: { pageSize: 20 },
      headers: apiKeyHeaders(client.connection.secret),
    }),
  );
}

export async function probe(client: ConnectionClient): Promise<ProbeResult> {
  const status = await client.json<{ version: string }>({
    path: "/api/v3/system/status",
    headers: apiKeyHeaders(client.connection.secret),
  });
  return { version: status.version, authVerified: true };
}

export async function resolve(
  client: ConnectionClient,
  config: FakeConfig,
): Promise<FakePayload> {
  const queue = await loadQueue(client);
  return {
    total: queue.totalRecords,
    items: queue.records.slice(0, config.limit).map((record) => ({
      id: record.id,
      title: record.title,
      progress:
        record.size > 0 ? 1 - Math.max(0, record.sizeleft) / record.size : 0,
    })),
  };
}
