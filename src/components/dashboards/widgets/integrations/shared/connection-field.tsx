"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import type { AppIntegration } from "@/generated/prisma/client";
import { APP_META } from "@/lib/dashboards/integrations/meta";
import type { WidgetAppConnectionOption } from "@/lib/services/dashboard-widget-targets";

// The "which connection does this widget read" field every app widget's
// settings form starts with. It offers the workspace's connections of this app
// only (a Radarr tile cannot be pointed at Sonarr), plus a link to the settings
// page where connections are created — the widget stores just the id.
export function ConnectionField({
  app,
  value,
  connections,
  onChange,
}: {
  app: AppIntegration;
  value: unknown;
  connections: WidgetAppConnectionOption[];
  onChange: (connectionId: string | null) => void;
}) {
  const t = useTranslations("integrations");
  const id = useId();
  const own = connections.filter((connection) => connection.app === app);
  const selected = typeof value === "string" ? value : "";
  // A stored id that no longer matches any connection (deleted) is shown as the
  // empty choice, which is what the tile is doing about it too.
  const current = own.some((connection) => connection.id === selected)
    ? selected
    : "";

  return (
    <Field>
      <FieldLabel htmlFor={id}>{t("connectionField.label")}</FieldLabel>
      <NativeSelect
        id={id}
        value={current}
        onChange={(event) => onChange(event.target.value || null)}
      >
        <NativeSelectOption value="">
          {own.length > 0
            ? t("connectionField.placeholder")
            : t("connectionField.empty", { app: APP_META[app].label })}
        </NativeSelectOption>
        {own.map((connection) => (
          <NativeSelectOption key={connection.id} value={connection.id}>
            {connection.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <FieldDescription>
        <Link
          href="/settings/integrations"
          className="underline underline-offset-2"
        >
          {t("connectionField.manage")}
        </Link>
      </FieldDescription>
    </Field>
  );
}
