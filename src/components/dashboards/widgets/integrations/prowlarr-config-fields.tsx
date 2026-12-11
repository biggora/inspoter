"use client";

import { FieldGroup } from "@/components/ui/field";
import { ConnectionField } from "@/components/dashboards/widgets/integrations/shared/connection-field";
import type { IntegrationConfigFieldsProps } from "@/components/dashboards/widgets/integrations/shared/types";

// The Prowlarr widget's settings form. `title` is the shared heading field,
// rendered by the caller; `config` is the stored config object and `onChange`
// patches it. Add the app's own fields after the connection picker.
export function ProwlarrConfigFields({
  config,
  onChange,
  targets,
  title,
}: IntegrationConfigFieldsProps) {
  return (
    <FieldGroup>
      {title}
      <ConnectionField
        app="PROWLARR"
        value={config.connectionId}
        connections={targets.appConnections}
        onChange={(connectionId) => onChange({ connectionId })}
      />
    </FieldGroup>
  );
}
