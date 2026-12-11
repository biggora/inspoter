"use client";

import { useTranslations } from "next-intl";

import { FieldGroup } from "@/components/ui/field";
import {
  CheckboxField,
  ConnectionField,
  NumberField,
  SelectField,
} from "@/components/dashboards/widgets/integrations/shared";
import type { IntegrationConfigFieldsProps } from "@/components/dashboards/widgets/integrations/shared/types";
import { prowlarrConfigSchema } from "@/lib/dashboards/integrations/prowlarr/schema";
import {
  PROWLARR_INDEXER_LISTS,
  PROWLARR_STATS_WINDOWS,
} from "@/lib/dashboards/integrations/prowlarr/types";

// The Prowlarr widget's settings form. `title` is the shared heading field,
// rendered by the caller; `config` is the stored config object and `onChange`
// patches it. A missing option shows the default it will be saved with.
const DEFAULTS = prowlarrConfigSchema.parse({});

export function ProwlarrConfigFields({
  config,
  onChange,
  targets,
  title,
}: IntegrationConfigFieldsProps) {
  const t = useTranslations("integrations.apps.prowlarr.config");
  const value = {
    indexerList: oneOf(
      config.indexerList,
      PROWLARR_INDEXER_LISTS,
      DEFAULTS.indexerList,
    ),
    limit: config.limit ?? DEFAULTS.limit,
    showStats:
      typeof config.showStats === "boolean"
        ? config.showStats
        : DEFAULTS.showStats,
    statsWindow: oneOf(
      config.statsWindow,
      PROWLARR_STATS_WINDOWS,
      DEFAULTS.statsWindow,
    ),
    showHealth:
      typeof config.showHealth === "boolean"
        ? config.showHealth
        : DEFAULTS.showHealth,
  };

  return (
    <FieldGroup>
      {title}
      <ConnectionField
        app="PROWLARR"
        value={config.connectionId}
        connections={targets.appConnections}
        onChange={(connectionId) => onChange({ connectionId })}
      />
      <SelectField
        label={t("indexerList")}
        value={value.indexerList}
        options={PROWLARR_INDEXER_LISTS.map((option) => ({
          value: option,
          label: t(`indexerListOption.${option}`),
        }))}
        onChange={(indexerList) => onChange({ indexerList })}
      />
      {value.indexerList !== "none" && (
        <NumberField
          label={t("limit")}
          value={value.limit}
          min={1}
          max={20}
          onChange={(limit) => onChange({ limit })}
        />
      )}
      <CheckboxField
        label={t("showStats")}
        checked={value.showStats}
        onChange={(showStats) => onChange({ showStats })}
      />
      {value.showStats && (
        <SelectField
          label={t("statsWindow")}
          value={value.statsWindow}
          options={PROWLARR_STATS_WINDOWS.map((option) => ({
            value: option,
            label: t(`statsWindowOption.${option}`),
          }))}
          onChange={(statsWindow) => onChange({ statsWindow })}
        />
      )}
      <CheckboxField
        label={t("showHealth")}
        checked={value.showHealth}
        onChange={(showHealth) => onChange({ showHealth })}
      />
    </FieldGroup>
  );
}

function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}
