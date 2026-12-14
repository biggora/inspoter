"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";

import { Checkbox } from "@/components/ui/checkbox";
import {
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import type { TokenScope } from "@/lib/mcp/scopes";

// Scope picker shared by the "new token" and "edit permissions" dialogs.
// Grouped by domain so the read/write pair reads as one decision; a token
// with nothing checked stays a plain webhook-ingest token.
const SCOPE_GROUPS: ReadonlyArray<{
  key: string;
  labelKey: string;
  hintKey?: string;
  scopes: ReadonlyArray<{ scope: TokenScope; accessKey: string }>;
}> = [
  {
    key: "mail",
    labelKey: "scopeGroupMail",
    scopes: [
      { scope: "mail:read", accessKey: "scopeAccessRead" },
      { scope: "mail:write", accessKey: "scopeAccessSend" },
    ],
  },
  {
    key: "alerts",
    labelKey: "scopeGroupAlerts",
    scopes: [
      { scope: "alerts:read", accessKey: "scopeAccessRead" },
      { scope: "alerts:write", accessKey: "scopeAccessCategorize" },
    ],
  },
  {
    key: "bookmarks",
    labelKey: "scopeGroupBookmarks",
    scopes: [
      { scope: "bookmarks:read", accessKey: "scopeAccessRead" },
      { scope: "bookmarks:write", accessKey: "scopeAccessCreate" },
    ],
  },
  {
    key: "kanban",
    labelKey: "scopeGroupKanban",
    scopes: [
      { scope: "kanban:read", accessKey: "scopeAccessRead" },
      { scope: "kanban:write", accessKey: "scopeAccessCreateAndMove" },
    ],
  },
  {
    key: "messages",
    labelKey: "scopeGroupMessages",
    scopes: [
      { scope: "messages:read", accessKey: "scopeAccessRead" },
      { scope: "messages:write", accessKey: "scopeAccessManage" },
    ],
  },
  {
    key: "contacts",
    labelKey: "scopeGroupContacts",
    scopes: [
      { scope: "contacts:read", accessKey: "scopeAccessRead" },
      { scope: "contacts:write", accessKey: "scopeAccessEdit" },
    ],
  },
  {
    key: "servers",
    labelKey: "scopeGroupServers",
    scopes: [{ scope: "servers:read", accessKey: "scopeAccessRead" }],
  },
  {
    key: "services",
    labelKey: "scopeGroupServices",
    scopes: [
      { scope: "services:read", accessKey: "scopeAccessRead" },
      { scope: "services:write", accessKey: "scopeAccessEditAndCheck" },
    ],
  },
  {
    key: "logs",
    labelKey: "scopeGroupLogs",
    scopes: [{ scope: "logs:read", accessKey: "scopeAccessRead" }],
  },
  {
    key: "notes",
    labelKey: "scopeGroupNotes",
    scopes: [
      { scope: "notes:read", accessKey: "scopeAccessRead" },
      { scope: "notes:write", accessKey: "scopeAccessEdit" },
    ],
  },
  {
    key: "activity",
    labelKey: "scopeGroupActivity",
    scopes: [{ scope: "activity:read", accessKey: "scopeAccessRead" }],
  },
  {
    key: "domains",
    labelKey: "scopeGroupDomains",
    scopes: [{ scope: "domains:read", accessKey: "scopeAccessRead" }],
  },
  {
    // Token-only: an in-app agent is never given this scope.
    key: "agents",
    labelKey: "scopeGroupAgents",
    hintKey: "scopeGroupAgentsHint",
    scopes: [
      { scope: "agents:read", accessKey: "scopeAccessRead" },
      { scope: "agents:write", accessKey: "scopeAccessConfigureAgents" },
    ],
  },
];

interface McpScopeFieldsProps {
  value: TokenScope[];
  onChange: (scopes: TokenScope[]) => void;
}

export function McpScopeFields({ value, onChange }: McpScopeFieldsProps) {
  const t = useTranslations("settings");
  const idPrefix = useId();

  function toggle(scope: TokenScope, checked: boolean) {
    // Editing agents needs reading them: ticking write ticks read, and
    // clearing read clears write.
    const next = new Set(value);
    if (checked) {
      next.add(scope);
      if (scope === "agents:write") next.add("agents:read");
    } else {
      next.delete(scope);
      if (scope === "agents:read") next.delete("agents:write");
    }
    onChange([...next]);
  }

  return (
    <FieldSet>
      <FieldLegend variant="label">{t("mcpScopesLabel")}</FieldLegend>
      <FieldDescription>{t("mcpScopesDescription")}</FieldDescription>
      <div className="flex flex-col gap-3">
        {SCOPE_GROUPS.map((group) => (
          // A nested fieldset per domain, so a screen reader announces
          // "Bookmarks, Search and read" — six checkboxes share the plain
          // "Search and read" label and would otherwise be indistinguishable.
          <FieldSet key={group.key} className="gap-1.5">
            <FieldLegend variant="label" className="text-sm font-medium">
              {t(group.labelKey)}
            </FieldLegend>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              {group.scopes.map(({ scope, accessKey }) => {
                const checkboxId = `${idPrefix}-${scope}`;
                return (
                  <div key={scope} className="flex items-center gap-2">
                    <Checkbox
                      id={checkboxId}
                      checked={value.includes(scope)}
                      onCheckedChange={(checked) =>
                        toggle(scope, checked === true)
                      }
                    />
                    <FieldLabel
                      htmlFor={checkboxId}
                      className="cursor-pointer font-normal"
                    >
                      {t(accessKey)}
                    </FieldLabel>
                  </div>
                );
              })}
            </div>
            {group.hintKey && (
              <FieldDescription>{t(group.hintKey)}</FieldDescription>
            )}
          </FieldSet>
        ))}
      </div>
    </FieldSet>
  );
}
