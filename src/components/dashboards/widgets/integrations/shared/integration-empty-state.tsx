"use client";

import { useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { Icon } from "@/components/ui/icon";
import type { AppIntegration } from "@/generated/prisma/client";
import {
  isIntegrationErrorCode,
  type IntegrationErrorCode,
} from "@/lib/dashboards/integrations/core/errors";
import { APP_META } from "@/lib/dashboards/integrations/meta";

// The one "nothing to draw" state of an app tile: the widget has no connection
// yet, its app is not built yet, or the app could not be read (credentials
// rejected, host unreachable, ...). Compact on purpose — a tile can be two grid
// cells tall.

export type IntegrationEmptyReason =
  "not_configured" | "not_implemented" | IntegrationErrorCode;

const ICONS: Record<string, string> = {
  not_configured: "ri-plug-line",
  not_implemented: "ri-time-line",
  AUTH_FAILED: "ri-lock-line",
  UNREACHABLE: "ri-wifi-off-line",
  TIMEOUT: "ri-timer-line",
  TLS_ERROR: "ri-shield-keyhole-line",
  SSO_REDIRECT: "ri-door-lock-line",
};

export function IntegrationEmptyState({
  app,
  reason,
}: {
  app: AppIntegration;
  reason: IntegrationEmptyReason;
}) {
  const t = useTranslations("integrations");
  const meta = APP_META[app];
  const icon = ICONS[reason] ?? "ri-error-warning-line";
  const isError = isIntegrationErrorCode(reason);

  return (
    <div className="flex h-full flex-col items-start justify-center gap-1 text-xs">
      <p className="flex items-center gap-1.5 font-medium text-foreground-700">
        <Icon name={icon} aria-hidden />
        {reason === "not_configured"
          ? t("emptyState.notConfiguredTitle")
          : reason === "not_implemented"
            ? t("emptyState.notImplementedTitle")
            : t("emptyState.errorTitle", { app: meta.label })}
      </p>
      <p className="break-words text-muted-foreground">
        {reason === "not_configured"
          ? t("emptyState.notConfiguredDescription", { app: meta.label })
          : reason === "not_implemented"
            ? t("emptyState.notImplementedDescription", {
                app: meta.label,
                about: t(`apps.${meta.app.toLowerCase()}.about`),
              })
            : t(`errors.${reason}`)}
      </p>
      {(reason === "not_configured" || isError) && (
        <Link
          href="/settings/integrations"
          className="text-primary underline underline-offset-2"
        >
          {t("emptyState.manageConnections")}
        </Link>
      )}
    </div>
  );
}
