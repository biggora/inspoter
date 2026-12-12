"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import type { AssistantAccess } from "@/generated/prisma/client";

// Gate 3 of FR-AGT-004 for external MCP servers: which of them one agent may
// use. Only servers whose assistant access is on are offered, plus any already
// selected whose access has since been turned off, so the operator can untick
// them. The token never reaches this component.

export interface AgentMcpServerOption {
  id: string;
  label: string;
  prefix: string;
  agentAccess: AssistantAccess;
}

interface AgentMcpServersFieldProps {
  servers: readonly AgentMcpServerOption[];
  value: readonly string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}

export function AgentMcpServersField({
  servers,
  value,
  onChange,
  disabled,
}: AgentMcpServersFieldProps) {
  const t = useTranslations("agents");
  const idPrefix = useId();
  const selected = new Set(value);
  const rows = servers.filter(
    (server) => server.agentAccess !== "NONE" || selected.has(server.id),
  );

  function toggle(id: string, checked: boolean): void {
    const next = new Set(selected);
    if (checked) next.add(id);
    else next.delete(id);
    onChange([...next]);
  }

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{t("mcpTitle")}</h3>
      <p className="text-muted-foreground text-sm">{t("mcpDescription")}</p>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("mcpEmpty")}{" "}
          <Link
            href="/settings/integrations"
            className="underline underline-offset-2"
          >
            {t("mcpManage")}
          </Link>
        </p>
      ) : (
        <div className="flex flex-col">
          {rows.map((server) => {
            const fieldId = `${idPrefix}-${server.id}`;
            return (
              <Field
                key={server.id}
                orientation="horizontal"
                className="border-b py-2 last:border-b-0"
              >
                <Checkbox
                  id={fieldId}
                  checked={selected.has(server.id)}
                  disabled={disabled}
                  onCheckedChange={(checked) =>
                    toggle(server.id, checked === true)
                  }
                />
                <FieldLabel
                  htmlFor={fieldId}
                  className="cursor-pointer font-normal break-all"
                >
                  {t("mcpRow", {
                    label: server.label,
                    prefix: server.prefix,
                    level: t(`appAccess${server.agentAccess}`),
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
