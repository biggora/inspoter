import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import { appLink } from "@/lib/dashboards/integrations/core/links";
import {
  fetchStatus,
  fetchTests,
  MYSPEED_ROW_LIMIT,
} from "@/lib/dashboards/integrations/myspeed/client";
import { buildPayload } from "@/lib/dashboards/integrations/myspeed/map";
import type { MyspeedConfig } from "@/lib/dashboards/integrations/myspeed/schema";
import type { MyspeedPayload } from "@/lib/dashboards/integrations/myspeed/types";

// Turns a connection and a widget config into the MySpeed tile's payload.
// Server-only. Two cached reads in parallel — the 30-day test list (the
// widget's data) and the optional paused/running flags — shared by every
// widget on the connection; each widget's range is applied afterwards.
export async function resolve(
  client: ConnectionClient,
  config: MyspeedConfig,
): Promise<MyspeedPayload> {
  const [rows, status] = await Promise.all([
    fetchTests(client),
    fetchStatus(client).catch(() => null),
  ]);
  return buildPayload(
    rows,
    status,
    {
      range: config.range,
      showChart: config.showChart,
      appUrl: appLink(client.connection),
      rowLimit: MYSPEED_ROW_LIMIT,
    },
    new Date(),
  );
}
