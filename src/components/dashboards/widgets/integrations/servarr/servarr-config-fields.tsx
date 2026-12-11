"use client";

import { useTranslations } from "next-intl";

import {
  FieldDescription,
  FieldGroup,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import {
  CheckboxField,
  ConnectionField,
  NumberField,
  type IntegrationConfigFieldsProps,
} from "@/components/dashboards/widgets/integrations/shared";
import {
  DEFAULT_RADARR_RELEASE_TYPES,
  DEFAULT_SERVARR_SECTIONS,
  DEFAULT_SERVARR_STATS,
  SERVARR_DAYS_AHEAD_MAX,
  SERVARR_LIMIT_MAX,
} from "@/lib/dashboards/integrations/servarr/schema";
import {
  RADARR_RELEASE_TYPES,
  SERVARR_LIBRARY_STATS,
  SERVARR_SECTIONS,
  SERVARR_STATS,
  type ServarrApp,
} from "@/lib/dashboards/integrations/servarr/types";

// The settings form the Radarr, Sonarr and Lidarr widgets share: connection,
// sections, counters, list size and the upcoming window. Options that only
// matter for a section show while that section is on. Labels come from the
// app's own `integrations.apps.<app>.config` subtree.

const APP_KIND = {
  radarr: "RADARR",
  sonarr: "SONARR",
  lidarr: "LIDARR",
} as const;

function stringList<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: readonly T[],
): T[] {
  if (!Array.isArray(value)) return [...fallback];
  return allowed.filter((entry) => value.includes(entry));
}

function toggle<T extends string>(
  canon: readonly T[],
  list: readonly T[],
  value: T,
  on: boolean,
): T[] {
  return canon.filter((entry) => (entry === value ? on : list.includes(entry)));
}

export function ServarrConfigFields({
  app,
  config,
  onChange,
  targets,
  title,
}: IntegrationConfigFieldsProps & { app: ServarrApp }) {
  const t = useTranslations(`integrations.apps.${app}`);
  const sections = stringList(
    config.sections,
    SERVARR_SECTIONS,
    DEFAULT_SERVARR_SECTIONS,
  );
  const stats = stringList(config.stats, SERVARR_STATS, DEFAULT_SERVARR_STATS);
  const releaseTypes = stringList(
    config.releaseTypes,
    RADARR_RELEASE_TYPES,
    DEFAULT_RADARR_RELEASE_TYPES,
  );
  const hasList = sections.includes("queue") || sections.includes("upcoming");
  const hasUpcoming = sections.includes("upcoming");

  return (
    <FieldGroup>
      {title}
      <ConnectionField
        app={APP_KIND[app]}
        value={config.connectionId}
        connections={targets.appConnections}
        onChange={(connectionId) => onChange({ connectionId })}
      />

      <FieldSet>
        <FieldLegend variant="label">{t("config.sections")}</FieldLegend>
        <FieldDescription>{t("config.sectionsHint")}</FieldDescription>
        {SERVARR_SECTIONS.map((section) => (
          <CheckboxField
            key={section}
            label={t(`sections.${section}`)}
            checked={sections.includes(section)}
            onChange={(on) => {
              const next = toggle(SERVARR_SECTIONS, sections, section, on);
              // The last section stays: a tile with nothing to show is a mistake.
              if (next.length > 0) onChange({ sections: next });
            }}
          />
        ))}
      </FieldSet>

      {sections.includes("stats") && (
        <FieldSet>
          <FieldLegend variant="label">{t("config.stats")}</FieldLegend>
          {SERVARR_STATS.map((stat) => (
            <CheckboxField
              key={stat}
              label={t(`stats.${stat}`)}
              checked={stats.includes(stat)}
              onChange={(on) =>
                onChange({ stats: toggle(SERVARR_STATS, stats, stat, on) })
              }
            />
          ))}
          {stats.some((stat) => SERVARR_LIBRARY_STATS.includes(stat)) && (
            <FieldDescription>{t("config.libraryHint")}</FieldDescription>
          )}
        </FieldSet>
      )}

      {hasList && (
        <NumberField
          label={t("config.limit")}
          value={config.limit ?? 5}
          min={1}
          max={SERVARR_LIMIT_MAX}
          onChange={(limit) => onChange({ limit })}
        />
      )}

      {hasUpcoming && (
        <>
          <NumberField
            label={t("config.daysAhead")}
            value={config.daysAhead ?? 7}
            min={1}
            max={SERVARR_DAYS_AHEAD_MAX}
            onChange={(daysAhead) => onChange({ daysAhead })}
          />
          <CheckboxField
            label={t("config.showUnmonitored")}
            checked={config.showUnmonitored === true}
            onChange={(showUnmonitored) => onChange({ showUnmonitored })}
          />
          {app === "radarr" && (
            <FieldSet>
              <FieldLegend variant="label">
                {t("config.releaseTypes")}
              </FieldLegend>
              {RADARR_RELEASE_TYPES.map((kind) => (
                <CheckboxField
                  key={kind}
                  label={t(`upcoming.kind.${kind}`)}
                  checked={releaseTypes.includes(kind)}
                  onChange={(on) =>
                    onChange({
                      releaseTypes: toggle(
                        RADARR_RELEASE_TYPES,
                        releaseTypes,
                        kind,
                        on,
                      ),
                    })
                  }
                />
              ))}
            </FieldSet>
          )}
        </>
      )}
    </FieldGroup>
  );
}
