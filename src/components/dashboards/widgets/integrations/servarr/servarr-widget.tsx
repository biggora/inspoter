"use client";

import { useId, type ReactNode } from "react";
import { useFormatter, useNow, useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { Icon } from "@/components/ui/icon";
import {
  IntegrationEmptyState,
  ListRow,
  ListRows,
  ProgressBar,
  StatTile,
  StatTileGrid,
  StatusPill,
  type StatusPillTone,
} from "@/components/dashboards/widgets/integrations/shared";
import type { IntegrationErrorCode } from "@/lib/dashboards/integrations/core/errors";
import type {
  ServarrApp,
  ServarrDiskVolume,
  ServarrHealthSummary,
  ServarrPayload,
  ServarrQueueItem,
  ServarrQueueSection,
  ServarrStat,
  ServarrStats,
  ServarrUpcomingItem,
} from "@/lib/dashboards/integrations/servarr/types";
import { formatServarrBytes } from "./format";

// The tile the Radarr, Sonarr and Lidarr widgets share. Strings come from the
// app's own `integrations.apps.<app>` subtree, which is where the per-app nouns
// live (movies / episodes / albums). Layout: a top line (health + "open"
// link), the counters, then the list sections in the order the payload names.
// The frame body scrolls, so a small tile shows the top of it — the health
// pill and the counters — and a larger one the lists too.

const APP_KIND = {
  radarr: "RADARR",
  sonarr: "SONARR",
  lidarr: "LIDARR",
} as const;

function useAppT(app: ServarrApp) {
  return useTranslations(`integrations.apps.${app}`);
}

export function ServarrWidget({
  app,
  data,
}: {
  app: ServarrApp;
  data: ServarrPayload | null;
}) {
  if (data === null) {
    return (
      <IntegrationEmptyState app={APP_KIND[app]} reason="not_configured" />
    );
  }
  return <ServarrTile data={data} />;
}

function ServarrTile({ data }: { data: ServarrPayload }) {
  const { app } = data;
  const t = useAppT(app);

  return (
    <div className="flex min-h-0 flex-col gap-2" data-slot="servarr-tile">
      <div className="flex min-w-0 items-center gap-2">
        {data.sections.includes("health") && (
          <HealthPill app={app} health={data.health} />
        )}
        <Link
          href={data.appUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("open")}
          title={t("open")}
          className="ml-auto shrink-0 text-muted-foreground hover:text-foreground-800"
        >
          <Icon name="ri-external-link-line" />
        </Link>
      </div>

      {data.sections.map((section) => {
        switch (section) {
          case "stats":
            return data.stats && data.statKeys.length > 0 ? (
              <Counters
                key={section}
                app={app}
                stats={data.stats}
                keys={data.statKeys}
                failed={data.failed}
              />
            ) : null;
          case "health":
            return data.health && data.health.items.length > 0 ? (
              <HealthItems key={section} health={data.health} />
            ) : null;
          case "queue":
            return (
              <Section key={section} title={t("sections.queue")}>
                <SectionBody app={app} code={data.failed.queue}>
                  {data.queue && <QueueList app={app} queue={data.queue} />}
                </SectionBody>
              </Section>
            );
          case "upcoming":
            return (
              <Section key={section} title={t("sections.upcoming")}>
                <SectionBody app={app} code={data.failed.upcoming}>
                  {data.upcoming && (
                    <UpcomingList app={app} upcoming={data.upcoming} />
                  )}
                </SectionBody>
              </Section>
            );
          case "disk":
            return (
              <Section key={section} title={t("sections.disk")}>
                <SectionBody app={app} code={data.failed.disk}>
                  {data.disk && <DiskList app={app} disk={data.disk} />}
                </SectionBody>
              </Section>
            );
        }
      })}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1">
      <h3 id={id} className="text-xs font-medium text-foreground-500">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** A section that failed on its own says so; the rest of the tile renders. */
function SectionBody({
  app,
  code,
  children,
}: {
  app: ServarrApp;
  code: IntegrationErrorCode | undefined;
  children: ReactNode;
}) {
  const t = useAppT(app);
  const tErrors = useTranslations("integrations.errors");
  if (code === undefined) return <>{children}</>;
  return (
    <p className="text-xs text-muted-foreground" title={tErrors(code)}>
      {t("sectionFailed")}
    </p>
  );
}

// ---- health ---------------------------------------------------------------------

function HealthPill({
  app,
  health,
}: {
  app: ServarrApp;
  health: ServarrHealthSummary | null;
}) {
  const t = useAppT(app);
  if (!health) {
    return <StatusPill tone="neutral">{t("health.unknown")}</StatusPill>;
  }
  if (health.errors > 0) {
    return (
      <StatusPill tone="error">
        {t("health.errors", { count: health.errors })}
      </StatusPill>
    );
  }
  if (health.warnings > 0) {
    return (
      <StatusPill tone="warning">
        {t("health.warnings", { count: health.warnings })}
      </StatusPill>
    );
  }
  if (health.notices > 0) {
    return (
      <StatusPill tone="info">
        {t("health.notices", { count: health.notices })}
      </StatusPill>
    );
  }
  return <StatusPill tone="success">{t("health.ok")}</StatusPill>;
}

const HEALTH_ICON = {
  error: "ri-error-warning-line text-destructive",
  warning: "ri-alert-line text-foreground-700",
  notice: "ri-information-line text-muted-foreground",
} as const;

/** The checks themselves, in the app's own words (it localises them). */
function HealthItems({ health }: { health: ServarrHealthSummary }) {
  return (
    <ul className="flex flex-col gap-1">
      {health.items.map((item, index) => (
        <li
          key={`${item.source}:${index}`}
          className="flex min-w-0 items-start gap-1.5 text-xs text-foreground-700"
        >
          <Icon name={HEALTH_ICON[item.type]} className="mt-px text-sm" />
          <span className="line-clamp-2 break-words">{item.message}</span>
        </li>
      ))}
    </ul>
  );
}

// ---- counters ---------------------------------------------------------------------

function Counters({
  app,
  stats,
  keys,
  failed,
}: {
  app: ServarrApp;
  stats: ServarrStats;
  keys: ServarrStat[];
  failed: ServarrPayload["failed"];
}) {
  const t = useAppT(app);
  const format = useFormatter();
  const libraryFailed = failed.library !== undefined;

  function value(stat: ServarrStat): { text: string; hint?: string } {
    switch (stat) {
      case "missing":
        return stats.missing === null
          ? { text: "—" }
          : { text: format.number(stats.missing) };
      case "queued":
        if (stats.queued === null) return { text: "—" };
        return {
          text: format.number(stats.queued),
          hint:
            stats.queueAttention === "error"
              ? t("hints.attentionError")
              : stats.queueAttention === "warning"
                ? t("hints.attentionWarning")
                : undefined,
        };
      default: {
        if (stats.libraryPending && !libraryFailed) {
          return { text: "…", hint: t("hints.libraryPending") };
        }
        const library = stats.library;
        if (!library) return { text: "—" };
        if (stat === "library") return { text: format.number(library.total) };
        if (stat === "monitored") {
          return { text: format.number(library.monitored) };
        }
        return { text: formatServarrBytes(library.sizeOnDiskBytes) };
      }
    }
  }

  const tooltip: Partial<Record<ServarrStat, string>> = {
    missing: t("hints.missing"),
    queued: t("hints.queued"),
    library: t("hints.library"),
    monitored: t("hints.library"),
    sizeOnDisk: t("hints.library"),
  };

  return (
    <StatTileGrid>
      {keys.map((stat) => {
        const { text, hint } = value(stat);
        return (
          <div key={stat} title={tooltip[stat]} className="min-w-0">
            <StatTile label={t(`stats.${stat}`)} value={text} hint={hint} />
          </div>
        );
      })}
    </StatTileGrid>
  );
}

// ---- queue -------------------------------------------------------------------------

function stateTone(item: ServarrQueueItem): StatusPillTone {
  if (item.attention === "error") return "error";
  if (item.attention === "warning") return "warning";
  if (item.state === "downloading" || item.state === "importing") return "info";
  if (item.state === "completed") return "success";
  return "neutral";
}

function QueueList({
  app,
  queue,
}: {
  app: ServarrApp;
  queue: ServarrQueueSection;
}) {
  const t = useAppT(app);
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });

  if (queue.items.length === 0) {
    return <p className="text-xs text-muted-foreground">{t("queue.empty")}</p>;
  }

  return (
    <>
      <ListRows className="flex-none overflow-visible">
        {queue.items.map((item) => {
          const detail = [
            item.code,
            item.recordCount > 1
              ? t("queue.records", { count: item.recordCount })
              : item.subtitle,
          ]
            .filter(Boolean)
            .join(" · ");
          const progress =
            item.progressPercent === null
              ? null
              : `${Math.floor(item.progressPercent)}%`;
          const eta =
            item.etaAt && Date.parse(item.etaAt) > now.getTime()
              ? format.relativeTime(new Date(item.etaAt), now)
              : null;
          return (
            <ListRow
              key={item.id}
              className="px-0"
              title={item.title}
              subtitle={detail || undefined}
              trailing={
                <span className="flex items-center gap-1.5">
                  {[progress, eta].filter(Boolean).join(" · ")}
                  <StatusPill tone={stateTone(item)}>
                    {t(`queue.state.${item.state}`)}
                  </StatusPill>
                </span>
              }
            >
              {item.progressPercent !== null && (
                <ProgressBar value={item.progressPercent} label={item.title} />
              )}
              {item.message && item.attention !== "none" && (
                <span
                  className={
                    item.attention === "error"
                      ? "truncate text-destructive"
                      : "truncate text-foreground-700"
                  }
                  title={item.message}
                >
                  {item.message}
                </span>
              )}
            </ListRow>
          );
        })}
      </ListRows>
      {queue.hiddenRecordCount > 0 && (
        <p className="text-xs text-muted-foreground">
          {t("queue.more", { count: queue.hiddenRecordCount })}
        </p>
      )}
    </>
  );
}

// ---- upcoming ------------------------------------------------------------------------

function UpcomingList({
  app,
  upcoming,
}: {
  app: ServarrApp;
  upcoming: { items: ServarrUpcomingItem[]; windowDays: number };
}) {
  const t = useAppT(app);
  const format = useFormatter();

  if (upcoming.items.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        {t("upcoming.empty", { days: upcoming.windowDays })}
      </p>
    );
  }

  return (
    <ListRows className="flex-none overflow-visible">
      {upcoming.items.map((item) => {
        const detail = [item.code, item.subtitle].filter(Boolean).join(" · ");
        return (
          <ListRow
            key={item.key}
            className="px-0"
            title={item.title}
            subtitle={detail || undefined}
            leading={
              item.hasFile ? (
                <Icon
                  name="ri-checkbox-circle-line"
                  className="text-primary-500"
                  aria-hidden={false}
                  role="img"
                  aria-label={t("upcoming.hasFile")}
                />
              ) : (
                <Icon
                  name="ri-calendar-line"
                  className="text-muted-foreground"
                />
              )
            }
            trailing={
              <span className="flex items-center gap-1.5">
                {format.dateTime(new Date(item.date), {
                  day: "numeric",
                  month: "short",
                  // Release dates are calendar days stored as UTC midnight;
                  // only Sonarr's air time is a real instant.
                  ...(item.dateKind === "airDate" ? {} : { timeZone: "UTC" }),
                })}
                {app === "radarr" && (
                  <StatusPill tone="neutral">
                    {t(`upcoming.kind.${item.dateKind}`)}
                  </StatusPill>
                )}
              </span>
            }
          />
        );
      })}
    </ListRows>
  );
}

// ---- disk -----------------------------------------------------------------------------

function DiskList({
  app,
  disk,
}: {
  app: ServarrApp;
  disk: ServarrDiskVolume[];
}) {
  const t = useAppT(app);
  return (
    <ul className="flex flex-col gap-1.5">
      {disk.map((volume) => {
        const name = volume.label || volume.path;
        const used =
          ((volume.totalBytes - volume.freeBytes) / volume.totalBytes) * 100;
        return (
          <li key={volume.path} className="flex min-w-0 flex-col gap-1 text-xs">
            <span className="flex items-baseline justify-between gap-2">
              <span className="truncate text-foreground-800">{name}</span>
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {t("disk.free", {
                  free: formatServarrBytes(volume.freeBytes),
                  total: formatServarrBytes(volume.totalBytes),
                })}
              </span>
            </span>
            <ProgressBar value={used} label={name} />
          </li>
        );
      })}
    </ul>
  );
}
