"use client";

import { useTranslations } from "next-intl";

import { FieldGroup } from "@/components/ui/field";
import {
  CheckboxField,
  SelectField,
} from "@/components/dashboards/widgets/integrations/shared/config-controls";
import { ConnectionField } from "@/components/dashboards/widgets/integrations/shared/connection-field";
import type { IntegrationConfigFieldsProps } from "@/components/dashboards/widgets/integrations/shared/types";
import {
  MYSPEED_RANGES,
  type MyspeedRange,
} from "@/lib/dashboards/integrations/myspeed/types";

const RANGE_KEYS = {
  "24h": "range24h",
  "7d": "range7d",
  "30d": "range30d",
} as const satisfies Record<MyspeedRange, string>;

const isRange = (value: unknown): value is MyspeedRange =>
  typeof value === "string" &&
  (MYSPEED_RANGES as readonly string[]).includes(value);

// The MySpeed widget's settings form: the connection, the history chart's
// range and whether to draw the chart. Defaults mirror schema.ts.
export function MyspeedConfigFields({
  config,
  onChange,
  targets,
  title,
}: IntegrationConfigFieldsProps) {
  const t = useTranslations("integrations.apps.myspeed");
  const showChart = config.showChart !== false;

  return (
    <FieldGroup>
      {title}
      <ConnectionField
        app="MYSPEED"
        value={config.connectionId}
        connections={targets.appConnections}
        onChange={(connectionId) => onChange({ connectionId })}
      />
      <CheckboxField
        label={t("showChartLabel")}
        hint={t("showChartHint")}
        checked={showChart}
        onChange={(next) => onChange({ showChart: next })}
      />
      {showChart && (
        <SelectField
          label={t("rangeLabel")}
          value={isRange(config.range) ? config.range : "7d"}
          options={MYSPEED_RANGES.map((range) => ({
            value: range,
            label: t(RANGE_KEYS[range]),
          }))}
          onChange={(range) => onChange({ range })}
        />
      )}
    </FieldGroup>
  );
}
