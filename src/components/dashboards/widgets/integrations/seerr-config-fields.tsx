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
  SelectField,
} from "@/components/dashboards/widgets/integrations/shared";
import type { IntegrationConfigFieldsProps } from "@/components/dashboards/widgets/integrations/shared/types";
import {
  seerrConfigSchema,
  SEERR_REQUEST_LIMIT_MAX,
  type SeerrConfig,
} from "@/lib/dashboards/integrations/seerr/schema";
import {
  SEERR_COUNT_FIELDS,
  SEERR_REQUEST_FILTERS,
  SEERR_REQUEST_SORTS,
  type SeerrCountField,
} from "@/lib/dashboards/integrations/seerr/types";

const DEFAULTS: SeerrConfig = seerrConfigSchema.parse({});

/** Each option read on its own, so one value being edited (an empty number
 *  box) does not reset the others to their defaults. */
function readValues(config: Record<string, unknown>): SeerrConfig {
  const parsed = seerrConfigSchema.safeParse(config);
  if (parsed.success) return parsed.data;
  const values = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS) as (keyof SeerrConfig)[]) {
    const field = seerrConfigSchema.shape[key].safeParse(config[key]);
    if (field.success) Object.assign(values, { [key]: field.data });
  }
  return values;
}

// The Seerr widget's settings form: the connection, which counts to show, and
// the recent-requests list. Values are read through the schema so a stored
// config missing a field shows its default.
export function SeerrConfigFields({
  config,
  onChange,
  targets,
  title,
}: IntegrationConfigFieldsProps) {
  const t = useTranslations("integrations.apps.seerr");
  const values = readValues(config);

  const toggleCount = (field: SeerrCountField, on: boolean) => {
    const next = new Set(values.counts);
    if (on) next.add(field);
    else next.delete(field);
    // Keep the display order fixed, whatever order the boxes were ticked in.
    onChange({ counts: SEERR_COUNT_FIELDS.filter((f) => next.has(f)) });
  };

  return (
    <FieldGroup>
      {title}
      <ConnectionField
        app="SEERR"
        value={config.connectionId}
        connections={targets.appConnections}
        onChange={(connectionId) => onChange({ connectionId })}
      />
      <FieldDescription>{t("adminKeyNotice")}</FieldDescription>

      <FieldSet>
        <FieldLegend variant="label">{t("countsLabel")}</FieldLegend>
        <div className="grid grid-cols-2 gap-2">
          {SEERR_COUNT_FIELDS.map((field) => (
            <CheckboxField
              key={field}
              label={t(`count.${field}`)}
              checked={values.counts.includes(field)}
              onChange={(on) => toggleCount(field, on)}
            />
          ))}
        </div>
      </FieldSet>
      <CheckboxField
        label={t("showIssuesLabel")}
        checked={values.showIssues}
        onChange={(showIssues) => onChange({ showIssues })}
      />

      <CheckboxField
        label={t("showRequestsLabel")}
        checked={values.showRequests}
        onChange={(showRequests) => onChange({ showRequests })}
      />
      {values.showRequests && (
        <>
          <SelectField
            label={t("statusFilterLabel")}
            value={values.statusFilter}
            options={SEERR_REQUEST_FILTERS.map((value) => ({
              value,
              label: t(`filter.${value}`),
            }))}
            onChange={(statusFilter) => onChange({ statusFilter })}
          />
          <SelectField
            label={t("sortLabel")}
            value={values.sort}
            options={SEERR_REQUEST_SORTS.map((value) => ({
              value,
              label: t(`sort.${value}`),
            }))}
            onChange={(sort) => onChange({ sort })}
          />
          <NumberField
            label={t("limitLabel")}
            hint={t("limitHint", { max: SEERR_REQUEST_LIMIT_MAX })}
            value={config.limit ?? values.limit}
            min={1}
            max={SEERR_REQUEST_LIMIT_MAX}
            onChange={(limit) => onChange({ limit })}
          />
          <CheckboxField
            label={t("showPostersLabel")}
            checked={values.showPosters}
            onChange={(showPosters) => onChange({ showPosters })}
          />
          <CheckboxField
            label={t("showRequesterLabel")}
            checked={values.showRequester}
            onChange={(showRequester) => onChange({ showRequester })}
          />
        </>
      )}
    </FieldGroup>
  );
}
