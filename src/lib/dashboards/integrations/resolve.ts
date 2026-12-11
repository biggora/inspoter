import type { DashboardWidget } from "@/generated/prisma/client";
import { createConnectionClient } from "@/lib/dashboards/integrations/core/client";
import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import { INTEGRATION_MODULES } from "@/lib/dashboards/integrations/registry";
import type { WidgetPayload } from "@/lib/dashboards/widget-payloads";
import { getResolved } from "@/lib/services/app-connections";
import { parseWidgetConfigOrDefaults } from "@/lib/validation/dashboards";
import { INTEGRATION_APPS } from "@/lib/dashboards/integrations/meta";

// The one resolver every self-hosted app widget goes through: parse the widget's
// config, load its connection (workspace-scoped, secret decrypted), hand a
// client for it to the app's own resolver, wrap what comes back as the widget
// payload. A per-app resolver therefore never sees a workspace id, a database
// or a raw config — only `(client, config)`.

type IntegrationKind = (typeof INTEGRATION_APPS)[number];

/**
 * Hard ceiling for one widget. `resolveWidgetData` waits for every widget with
 * `Promise.all`, so a slow app (a chain of calls, each within its own 8 s
 * timeout) must not hold the whole dashboard; the tile shows TIMEOUT instead.
 */
export const WIDGET_DEADLINE_MS = 12_000;

function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new IntegrationError("TIMEOUT")), ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

export function isIntegrationKind(
  kind: DashboardWidget["kind"],
): kind is IntegrationKind {
  return (INTEGRATION_APPS as readonly string[]).includes(kind);
}

export async function resolveIntegrationWidget(
  workspaceId: string,
  widget: Pick<DashboardWidget, "kind" | "config"> & {
    kind: IntegrationKind;
  },
): Promise<WidgetPayload> {
  const { kind } = widget;
  const config = parseWidgetConfigOrDefaults(kind, widget.config);
  if (!config) return { error: `${kind}_CONFIG_INVALID` };

  // No connection chosen yet: the tile asks for one instead of fetching.
  if (!config.connectionId) return { kind, data: null } as WidgetPayload;

  // A connection that was deleted, belongs to another workspace, or is another
  // app's is the same thing to the tile: there is nothing to read from.
  const connection = await getResolved(workspaceId, config.connectionId);
  if (!connection || connection.app !== kind) {
    throw new IntegrationError("CONNECTION_NOT_FOUND");
  }

  const data = await withDeadline(
    INTEGRATION_MODULES[kind].resolve(
      createConnectionClient(connection),
      config as never,
    ),
    WIDGET_DEADLINE_MS,
  );
  return { kind, data } as WidgetPayload;
}
