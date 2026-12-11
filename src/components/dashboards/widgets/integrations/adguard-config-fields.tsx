"use client";

import { useTranslations } from "next-intl";

import { FieldDescription, FieldGroup } from "@/components/ui/field";
import {
  CheckboxField,
  ConnectionField,
  NumberField,
  SelectField,
} from "@/components/dashboards/widgets/integrations/shared";
import type { IntegrationConfigFieldsProps } from "@/components/dashboards/widgets/integrations/shared/types";
import { adguardConfigSchema } from "@/lib/dashboards/integrations/adguard/schema";
import { ADGUARD_RANGES } from "@/lib/dashboards/integrations/adguard/types";

const TOGGLES = [
  "showGraph",
  "showTopBlocked",
  "showTopClients",
  "showTopQueried",
] as const;

// The AdGuard Home widget's settings form: the connection, the time window,
// which blocks the tile shows and how many rows a top list has. Unset options
// show their defaults (the same ones the resolver applies).
export function AdguardConfigFields({
  config,
  onChange,
  targets,
  title,
}: IntegrationConfigFieldsProps) {
  const t = useTranslations("integrations.apps.adguard.config");
  // Field by field, so one out-of-range value (a limit being typed) does not
  // reset the others to their defaults.
  const defaults = adguardConfigSchema.parse({});
  const range = ADGUARD_RANGES.find((value) => value === config.range);
  const toggle = (key: (typeof TOGGLES)[number]) =>
    typeof config[key] === "boolean" ? config[key] : defaults[key];

  return (
    <FieldGroup>
      {title}
      <ConnectionField
        app="ADGUARD"
        value={config.connectionId}
        connections={targets.appConnections}
        onChange={(connectionId) => onChange({ connectionId })}
      />
      <div className="flex flex-col gap-1">
        <SelectField
          label={t("rangeLabel")}
          value={range ?? defaults.range}
          options={ADGUARD_RANGES.map((range) => ({
            value: range,
            label: t(`range.${range}`),
          }))}
          onChange={(range) => onChange({ range })}
        />
        <FieldDescription>{t("rangeHint")}</FieldDescription>
      </div>
      {TOGGLES.map((key) => (
        <CheckboxField
          key={key}
          label={t(key)}
          checked={toggle(key)}
          onChange={(checked) => onChange({ [key]: checked })}
        />
      ))}
      <NumberField
        label={t("limitLabel")}
        value={config.limit ?? defaults.limit}
        min={1}
        max={20}
        onChange={(limit) => onChange({ limit })}
      />
    </FieldGroup>
  );
}
