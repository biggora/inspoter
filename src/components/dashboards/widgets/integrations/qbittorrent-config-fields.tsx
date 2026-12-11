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
import {
  QBITTORRENT_DEFAULTS,
  QBITTORRENT_FILTERS,
  QBITTORRENT_LIMIT_MAX,
  QBITTORRENT_SORTS,
} from "@/lib/dashboards/integrations/qbittorrent/types";

// The qBittorrent widget's settings form: the connection, then the list
// options. A stored config may predate an option, so every read falls back to
// the schema's default.
export function QbittorrentConfigFields({
  config,
  onChange,
  targets,
  title,
}: IntegrationConfigFieldsProps) {
  const t = useTranslations("integrations.apps.qbittorrent.config");
  const flag = (key: keyof typeof QBITTORRENT_DEFAULTS) =>
    typeof config[key] === "boolean"
      ? (config[key] as boolean)
      : (QBITTORRENT_DEFAULTS[key] as boolean);
  const choice = <T extends string>(
    key: "filter" | "sort",
    allowed: readonly T[],
  ): T => {
    const value = config[key];
    return allowed.includes(value as T)
      ? (value as T)
      : (QBITTORRENT_DEFAULTS[key] as T);
  };
  const showTorrents = flag("showTorrents");

  return (
    <FieldGroup>
      {title}
      <ConnectionField
        app="QBITTORRENT"
        value={config.connectionId}
        connections={targets.appConnections}
        onChange={(connectionId) => onChange({ connectionId })}
      />
      <CheckboxField
        label={t("showTorrents")}
        checked={showTorrents}
        onChange={(checked) => onChange({ showTorrents: checked })}
      />
      {showTorrents && (
        <>
          <SelectField
            label={t("filter")}
            value={choice("filter", QBITTORRENT_FILTERS)}
            options={QBITTORRENT_FILTERS.map((value) => ({
              value,
              label: t(`filterOption.${value}`),
            }))}
            onChange={(filter) => onChange({ filter })}
          />
          <SelectField
            label={t("sort")}
            value={choice("sort", QBITTORRENT_SORTS)}
            options={QBITTORRENT_SORTS.map((value) => ({
              value,
              label: t(`sortOption.${value}`),
            }))}
            onChange={(sort) => onChange({ sort })}
          />
          <CheckboxField
            label={t("descending")}
            checked={flag("descending")}
            onChange={(checked) => onChange({ descending: checked })}
          />
          <CheckboxField
            label={t("hideCompleted")}
            hint={t("hideCompletedHint")}
            checked={flag("hideCompleted")}
            onChange={(checked) => onChange({ hideCompleted: checked })}
          />
          <NumberField
            label={t("limit")}
            value={config.limit ?? QBITTORRENT_DEFAULTS.limit}
            min={1}
            max={QBITTORRENT_LIMIT_MAX}
            onChange={(limit) => onChange({ limit })}
          />
        </>
      )}
      <CheckboxField
        label={t("showFooter")}
        checked={flag("showFooter")}
        onChange={(checked) => onChange({ showFooter: checked })}
      />
    </FieldGroup>
  );
}
