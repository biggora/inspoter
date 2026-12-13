"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import type {
  AppIntegration,
  AssistantAccess,
} from "@/generated/prisma/client";
import { APP_META } from "@/lib/dashboards/integrations/meta";

// Gate 3 of FR-AGT-004: which app connections one agent may use. Only
// connections whose assistant access is on are offered, plus any already
// selected whose access has since been turned off, so the operator can untick
// them. Secrets never reach this component — it gets id, app, label and level.

export interface AgentAppConnectionOption {
  id: string;
  app: AppIntegration;
  label: string;
  agentAccess: AssistantAccess;
}

interface AgentAppsFieldProps {
  connections: readonly AgentAppConnectionOption[];
  value: readonly string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}

export function AgentAppsField({
  connections,
  value,
  onChange,
  disabled,
}: AgentAppsFieldProps) {
  const t = useTranslations("agents");
  const idPrefix = useId();
  const selected = new Set(value);
  const rows = connections.filter(
    (connection) =>
      connection.agentAccess !== "NONE" || selected.has(connection.id),
  );

  function toggle(id: string, checked: boolean): void {
    const next = new Set(selected);
    if (checked) next.add(id);
    else next.delete(id);
    onChange([...next]);
  }

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{t("appsTitle")}</h3>
      <p className="text-muted-foreground text-sm">{t("appsDescription")}</p>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("appsEmpty")}{" "}
          <Link
            href="/settings/integrations"
            className="underline underline-offset-2"
          >
            {t("appsManage")}
          </Link>
        </p>
      ) : (
        <div className="flex flex-col">
          {rows.map((connection) => {
            const fieldId = `${idPrefix}-${connection.id}`;
            return (
              <Field
                key={connection.id}
                orientation="horizontal"
                className="border-b py-2 last:border-b-0"
              >
                <Checkbox
                  id={fieldId}
                  checked={selected.has(connection.id)}
                  disabled={disabled}
                  onCheckedChange={(checked) =>
                    toggle(connection.id, checked === true)
                  }
                />
                <FieldLabel
                  htmlFor={fieldId}
                  className="cursor-pointer font-normal"
                >
                  {t("appRow", {
                    label: connection.label,
                    app: APP_META[connection.app].label,
                    level: t(`appAccess${connection.agentAccess}`),
                  })}
                </FieldLabel>
              </Field>
            );
          })}
        </div>
      )}
    </section>
  );
}
