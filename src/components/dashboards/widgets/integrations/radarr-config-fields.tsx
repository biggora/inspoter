"use client";

import { ServarrConfigFields } from "@/components/dashboards/widgets/integrations/servarr/servarr-config-fields";
import type { IntegrationConfigFieldsProps } from "@/components/dashboards/widgets/integrations/shared/types";

// The Radarr widget's settings form: the connection picker plus the shared
// Servarr options (./servarr/servarr-config-fields.tsx).
export function RadarrConfigFields(props: IntegrationConfigFieldsProps) {
  return <ServarrConfigFields app="radarr" {...props} />;
}
