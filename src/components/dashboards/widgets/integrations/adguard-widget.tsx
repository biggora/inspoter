"use client";

import { useFormatter, useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import {
  IntegrationEmptyState,
  ListRow,
  ListRows,
  StatTile,
  StatusPill,
} from "@/components/dashboards/widgets/integrations/shared";
import {
  useTileSize,
  type TileSize,
} from "@/components/dashboards/widgets/integrations/shared/use-tile-size";
import type {
  AdguardPayload,
  AdguardTopEntry,
} from "@/lib/dashboards/integrations/adguard/types";
import { AdguardGraph } from "./adguard-graph";

// The AdGuard Home tile. `data` is null while the widget has no connection yet;
// failures never get here (the frame shows the localised error card).
//
// What it shows depends on the tile's measured body size:
//   compact  (2×2 and other small tiles) — blocked share, "N of M", and the
//            protection chip only when protection is not on;
//   standard (the 4×3 default)           — chip + window, four figures, graph;
//            one top list once the tile is tall enough;
//   large    (6×4 and up)                — the same with full numbers, the
//            breakdown, a taller graph, every enabled list and a footer link.

type Tier = "compact" | "standard" | "large";

/** Body px of a 4-row tile is ~275 (72 px rows, 16 px gaps, ~61 px chrome). */
const LIST_MIN_HEIGHT = 240;

function tierOf(size: TileSize | null): Tier {
  // Before the first measurement (server render) assume the default tile.
  if (!size) return "standard";
  if (size.width < 240 || size.height < 140) return "compact";
  if (size.width >= 480 && size.height >= LIST_MIN_HEIGHT) return "large";
  return "standard";
}

export function AdguardWidget({ data }: { data: AdguardPayload | null }) {
  // The measured element is always rendered, so the observer is attached even
  // when the first payload is "not configured".
  const { ref, size } = useTileSize<HTMLDivElement>();
  const tier = tierOf(size);
  return (
    <div
      ref={ref}
      data-tier={tier}
      className="flex h-full w-full min-w-0 flex-col gap-2"
    >
      {data === null ? (
        <IntegrationEmptyState app="ADGUARD" reason="not_configured" />
      ) : tier === "compact" ? (
        <CompactBody data={data} />
      ) : (
        <FullBody
          data={data}
          large={tier === "large"}
          showList={tier === "large" || (size?.height ?? 0) >= LIST_MIN_HEIGHT}
        />
      )}
    </div>
  );
}

function ProtectionPill({ protection }: Pick<AdguardPayload, "protection">) {
  const t = useTranslations("integrations.apps.adguard.protection");
  if (protection.enabled)
    return <StatusPill tone="success">{t("on")}</StatusPill>;
  if (protection.pausedForMs !== null) {
    return (
      <StatusPill tone="warning">
        {t("paused", {
          minutes: Math.max(1, Math.ceil(protection.pausedForMs / 60_000)),
        })}
      </StatusPill>
    );
  }
  return <StatusPill tone="error">{t("off")}</StatusPill>;
}

function useFigures(data: AdguardPayload, compactNumbers: boolean) {
  const format = useFormatter();
  const t = useTranslations("integrations.apps.adguard");
  const count = (value: number) =>
    format.number(
      value,
      compactNumbers && value >= 10_000
        ? { notation: "compact", maximumFractionDigits: 1 }
        : undefined,
    );
  const { totals } = data;
  return {
    queries: count(totals.queries),
    blocked: count(totals.blocked),
    percent:
      totals.blockedPercent === null
        ? "—"
        : format.number(totals.blockedPercent / 100, {
            style: "percent",
            maximumFractionDigits: 1,
          }),
    avg:
      totals.avgProcessingMs === null
        ? "—"
        : t("avgTimeValue", {
            ms: format.number(totals.avgProcessingMs, {
              maximumFractionDigits: totals.avgProcessingMs < 10 ? 1 : 0,
            }),
          }),
  };
}

function CompactBody({ data }: { data: AdguardPayload }) {
  const t = useTranslations("integrations.apps.adguard");
  const figures = useFigures(data, true);
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-center gap-1">
      {data.statsEnabled ? (
        <>
          <p className="flex min-w-0 items-baseline gap-1.5">
            <span className="font-heading text-2xl leading-none font-semibold text-foreground-900 tabular-nums">
              {figures.percent}
            </span>
            <span className="truncate text-xs text-foreground-500">
              {t("stat.blockedPercent")}
            </span>
          </p>
          <p className="truncate text-xs text-muted-foreground tabular-nums">
            {t("blockedOf", {
              blocked: figures.blocked,
              queries: figures.queries,
            })}
          </p>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{t("statsDisabled")}</p>
      )}
      {!data.protection.enabled && (
        <div>
          <ProtectionPill protection={data.protection} />
        </div>
      )}
    </div>
  );
}

function WindowCaption({ window }: Pick<AdguardPayload, "window">) {
  const t = useTranslations("integrations.apps.adguard.window");
  // 168 hourly buckets read better as "Last 7 days".
  if (window.unit === "days") return t("days", { count: window.points });
  if (window.points > 24 && window.points % 24 === 0) {
    return t("days", { count: window.points / 24 });
  }
  return t("hours", { count: window.points });
}

function FullBody({
  data,
  large,
  showList,
}: {
  data: AdguardPayload;
  large: boolean;
  showList: boolean;
}) {
  const t = useTranslations("integrations.apps.adguard");
  const format = useFormatter();
  const figures = useFigures(data, !large);
  const { totals } = data;
  const breakdown = t("breakdown", {
    filters: format.number(totals.blockedByFilter),
    safeBrowsing: format.number(totals.blockedSafeBrowsing),
    parental: format.number(totals.blockedParental),
    safeSearch: format.number(totals.safeSearchEnforced),
  });
  const lists = [
    { key: "blocked", entries: data.topBlocked },
    { key: "clients", entries: data.topClients },
    { key: "queried", entries: data.topQueried },
  ].filter(
    (list): list is { key: string; entries: AdguardTopEntry[] } =>
      list.entries !== null,
  );
  const shownLists = !showList ? [] : large ? lists : lists.slice(0, 1);

  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <ProtectionPill protection={data.protection} />
        {data.statsEnabled && (
          <span className="truncate text-muted-foreground">
            <WindowCaption window={data.window} />
          </span>
        )}
      </div>
      {!data.statsEnabled ? (
        <p className="text-xs text-muted-foreground">{t("statsDisabled")}</p>
      ) : (
        <>
          {data.windowFallback && (
            <p className="text-xs text-muted-foreground">
              {t("windowFallback")}
            </p>
          )}
          <div className="grid grid-cols-2 gap-2 @xs/widget:grid-cols-4">
            <StatTile label={t("stat.queries")} value={figures.queries} />
            <StatTile
              label={t("stat.blocked")}
              value={<span title={breakdown}>{figures.blocked}</span>}
            />
            <StatTile
              label={t("stat.blockedPercent")}
              value={figures.percent}
            />
            <StatTile label={t("stat.avgTime")} value={figures.avg} />
          </div>
          {totals.queries === 0 ? (
            <p className="text-xs text-muted-foreground">{t("noQueries")}</p>
          ) : (
            <>
              {large && (
                <p className="truncate text-xs text-muted-foreground tabular-nums">
                  {breakdown}
                </p>
              )}
              {data.series && (
                <AdguardGraph
                  queries={data.series.queries}
                  blocked={data.series.blocked}
                  height={large ? 72 : 36}
                />
              )}
            </>
          )}
          {shownLists.length > 0 && (
            <div className="grid min-h-0 flex-1 gap-3 @lg/widget:grid-cols-2 @4xl/widget:grid-cols-3">
              {shownLists.map((list) => (
                <TopList
                  key={list.key}
                  kind={list.key}
                  entries={list.entries}
                />
              ))}
            </div>
          )}
        </>
      )}
      {large && (
        <div className="mt-auto flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="truncate">
            {data.version ? t("version", { version: data.version }) : null}
          </span>
          <Link
            href={data.link}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 text-primary underline underline-offset-2"
          >
            {t("open")}
          </Link>
        </div>
      )}
    </>
  );
}

function TopList({
  kind,
  entries,
}: {
  kind: string;
  entries: AdguardTopEntry[];
}) {
  const t = useTranslations("integrations.apps.adguard.top");
  const format = useFormatter();
  return (
    <section className="flex min-h-0 min-w-0 flex-col gap-1">
      <h3 className="text-xs font-medium text-foreground-700">{t(kind)}</h3>
      {entries.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("empty")}</p>
      ) : (
        <ListRows>
          {entries.map((entry) => (
            <ListRow
              key={entry.name}
              title={entry.name}
              trailing={
                entry.share === null
                  ? format.number(entry.count)
                  : `${format.number(entry.count)} · ${format.number(
                      entry.share,
                      {
                        style: "percent",
                        maximumFractionDigits: 0,
                      },
                    )}`
              }
            />
          ))}
        </ListRows>
      )}
    </section>
  );
}
