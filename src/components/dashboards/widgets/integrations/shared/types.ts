import type { ReactNode } from "react";
import type { WidgetTargets } from "@/lib/services/dashboard-widget-targets";

/** Props of every integrations/<app>-config-fields.tsx. */
export interface IntegrationConfigFieldsProps {
  /** The stored config object, as the settings dialog holds it. */
  config: Record<string, unknown> & { connectionId?: unknown };
  /** Patches the config (merged into the dialog's state). */
  onChange: (patch: Record<string, unknown>) => void;
  targets: WidgetTargets;
  /** The shared "title" field, already bound to the config; render it first. */
  title: ReactNode;
}
