"use client";

import { ServarrConfigFields } from "@/components/dashboards/widgets/integrations/servarr/servarr-config-fields";
import type { IntegrationConfigFieldsProps } from "@/components/dashboards/widgets/integrations/shared/types";

// The Lidarr widget's settings form: the connection picker plus the shared
// Servarr options (./servarr/servarr-config-fields.tsx).
export function LidarrConfigFields(props: IntegrationConfigFieldsProps) {
  return <ServarrConfigFields app="lidarr" {...props} />;
}
