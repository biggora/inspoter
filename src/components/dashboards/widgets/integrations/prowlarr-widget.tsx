"use client";

import { useFormatter, useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { Icon } from "@/components/ui/icon";
import {
  IntegrationEmptyState,
  ListRow,
  ListRows,
  StatusPill,
} from "@/components/dashboards/widgets/integrations/shared";
import type {
  ProwlarrIndexer,
  ProwlarrIndexerState,
  ProwlarrPayload,
} from "@/lib/dashboards/integrations/prowlarr/types";
import { cn } from "@/lib/utils";

// The Prowlarr tile. `data` is null while the widget has no connection yet.
//
// What it shows grows with the tile's width (container queries on the widget
// body, like every other tile). Widths for a 1440 px screen, where a column
// is ~80 px: 3 columns ≈ 15rem, 4 ≈ 21rem, 6 ≈ 33rem; a phone's single
// column ≈ 20rem.
//   narrow (the 3×2 minimum)  enabled/total, a failing/healthy pill, one line
//                             of queries and grabs, the health-issue count;
//   from 18rem (the 4×3       adds failed queries and the indexer list,
//   default, phones)          failing first;
//   from 32rem (6 columns)    adds protocol, average response time and
//                             failure rate per row, and the health messages.

const DOT_TONE: Record<ProwlarrIndexerState, string> = {
  failing: "text-[var(--error-text)]",
  disabled: "text-muted-foreground",
  healthy: "text-[var(--success-text)]",
};

const PRIVACY_ICON: Record<ProwlarrIndexer["privacy"], string> = {
  private: "ri-lock-line",
  semiPrivate: "ri-lock-unlock-line",
  public: "ri-global-line",
  unknown: "ri-question-line",
};

export function ProwlarrWidget({ data }: { data: ProwlarrPayload | null }) {
  const t = useTranslations("integrations.apps.prowlarr");
  const format = useFormatter();

  if (data === null) {
    return <IntegrationEmptyState app="PROWLARR" reason="not_configured" />;
  }

  const { counts, stats, health } = data;
  const number = (value: number) => format.number(value);
  const more = data.indexersMatched - data.indexers.length;
  const issues = health ? health.errors + health.warnings : 0;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="flex min-w-0 items-baseline gap-1.5">
          <span className="font-heading text-2xl leading-none font-semibold text-foreground-900 tabular-nums">
            {number(counts.enabled)}/{number(counts.total)}
          </span>
          <span className="truncate text-muted-foreground">
            {t("enabledLabel")}
          </span>
        </p>
        {counts.total > 0 &&
          (counts.failing > 0 ? (
            <StatusPill tone="error">
              {t("failing", { count: counts.failing })}
            </StatusPill>
          ) : (
            <StatusPill tone="success">{t("allHealthy")}</StatusPill>
          ))}
      </div>

      {stats ? (
        <dl className="flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground">
          <StatItem label={t("queries")} value={number(stats.queries)} />
          <StatItem label={t("grabs")} value={number(stats.grabs)} />
          <StatItem
            label={t("failedQueries")}
            value={number(stats.failedQueries)}
            className="hidden @[18rem]/widget:flex"
          />
          <span>{t(`window.${stats.window}`)}</span>
        </dl>
      ) : (
        data.unavailable.includes("stats") && (
          <p className="text-muted-foreground">{t("statsUnavailable")}</p>
        )
      )}

      {counts.total === 0 ? (
        <p className="text-muted-foreground">{t("empty")}</p>
      ) : (
        data.indexers.length > 0 && (
          <div
            data-slot="prowlarr-indexers"
            className="hidden min-h-0 flex-1 flex-col gap-0.5 @[18rem]/widget:flex"
          >
            <ListRows className="-mx-1.5">
              {data.indexers.map((indexer) => (
                <IndexerRow key={indexer.id} indexer={indexer} />
              ))}
            </ListRows>
            {more > 0 && (
              <p className="px-0.5 text-muted-foreground">
                {t("more", { count: more })}
              </p>
            )}
          </div>
        )
      )}

      {issues > 0 && health && (
        <div
          className={cn(
            "flex flex-col gap-0.5",
            health.errors > 0
              ? "text-[var(--error-text)]"
              : "text-[var(--warning-text)]",
          )}
        >
          <p className="flex items-center gap-1.5 font-medium">
            <Icon name="ri-heart-pulse-line" />
            {t("healthIssues", { count: issues })}
          </p>
          <ul
            data-slot="prowlarr-health"
            className="hidden flex-col gap-0.5 text-foreground-700 @[32rem]/widget:flex"
          >
            {health.items.map((item, index) => (
              <li key={index} className="line-clamp-2 break-words">
                {item.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {data.unavailable.includes("health") && (
        <p className="text-muted-foreground">{t("healthUnavailable")}</p>
      )}

      <p className="mt-auto flex items-center justify-between gap-2 text-muted-foreground">
        <Link
          href={data.appUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="truncate text-primary underline underline-offset-2"
        >
          {t("openApp")}
        </Link>
        {data.version && (
          <span className="shrink-0 tabular-nums">
            {t("version", { version: data.version })}
          </span>
        )}
      </p>
    </div>
  );
}

function StatItem({
  label,
  value,
  className,
}: {
  label: string;
  value: string;
  className?: string;
}) {
  return (
    <div className={cn("flex items-baseline gap-1", className)}>
      <dt>{label}</dt>
      <dd className="font-medium text-foreground-800 tabular-nums">{value}</dd>
    </div>
  );
}

function IndexerRow({ indexer }: { indexer: ProwlarrIndexer }) {
  const t = useTranslations("integrations.apps.prowlarr");
  const format = useFormatter();
  const state = t(`state.${indexer.state}`);

  const subtitle =
    indexer.state === "failing"
      ? indexer.disabledUntil
        ? t("blockedUntil", {
            time: format.dateTime(new Date(indexer.disabledUntil), {
              dateStyle: "short",
              timeStyle: "short",
            }),
          })
        : state
      : indexer.state === "disabled"
        ? state
        : undefined;

  const failureRate =
    indexer.queries && indexer.failedQueries !== null
      ? indexer.failedQueries / indexer.queries
      : null;

  return (
    <ListRow
      leading={
        <span
          role="img"
          aria-label={state}
          className={cn("flex", DOT_TONE[indexer.state])}
        >
          <span className="block size-2 rounded-full bg-current" />
        </span>
      }
      title={
        <span className="flex min-w-0 items-center gap-1">
          <span className="truncate">{indexer.name}</span>
          <Icon
            name={PRIVACY_ICON[indexer.privacy]}
            className="text-xs text-muted-foreground"
            aria-hidden={false}
            role="img"
            aria-label={t(`privacy.${indexer.privacy}`)}
            title={t(`privacy.${indexer.privacy}`)}
          />
        </span>
      }
      subtitle={subtitle}
      trailing={
        <span className="flex items-center gap-3">
          <span className="hidden @[32rem]/widget:inline">
            {t(`protocol.${indexer.protocol}`)}
          </span>
          {indexer.avgResponseMs !== null && (
            <span className="hidden @[32rem]/widget:inline">
              {t("responseTime", {
                ms: format.number(Math.round(indexer.avgResponseMs)),
              })}
            </span>
          )}
          {failureRate !== null && (
            <span className="hidden @[32rem]/widget:inline">
              {t("failureRate", {
                rate: format.number(failureRate, {
                  style: "percent",
                  maximumFractionDigits: 0,
                }),
              })}
            </span>
          )}
          {indexer.queries !== null && indexer.grabs !== null && (
            <span title={t("rowStatsTitle")}>
              {t("rowStats", {
                queries: format.number(indexer.queries),
                grabs: format.number(indexer.grabs),
              })}
            </span>
          )}
        </span>
      }
    />
  );
}
