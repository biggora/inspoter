"use client";

import type { ReactNode } from "react";
import { useFormatter, useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { Icon } from "@/components/ui/icon";
import {
  IntegrationEmptyState,
  Sparkline,
  StatTile,
  StatusPill,
} from "@/components/dashboards/widgets/integrations/shared";
import { useWidgetRelativeTime } from "@/components/dashboards/widgets/use-widget-time";
import type {
  MyspeedAverage,
  MyspeedPayload,
  MyspeedRange,
} from "@/lib/dashboards/integrations/myspeed/types";

// The MySpeed tile. `data` is null while the widget has no connection yet.
//
// The tile knows only its width (`@container/widget`), not its height, so the
// content is ordered by importance and sized for the grid's 72 px rows:
//   - always (fits a 3×2 tile, ~100 px of body): the latest download, upload
//     and ping, then when it ran, its state and a link to the app;
//   - from a 16rem-wide body (a 4-column tile on a 1280 px screen; the body of
//     a 4×3 tile is ~190 px tall): the units move onto the value line, and the
//     24 h / 7 d / 30 d averages and, if the chart is on, the download and
//     upload sparklines over the range are added.
// Failed tests, when any, are counted in a last line. A tile too short for its
// content scrolls, as every widget body does.

type T = ReturnType<typeof useTranslations<"integrations.apps.myspeed">>;
type Format = ReturnType<typeof useFormatter>;

const RANGE_KEYS = {
  "24h": "range24h",
  "7d": "range7d",
  "30d": "range30d",
} as const satisfies Record<MyspeedRange, string>;

const RANGE_HOURS: Record<MyspeedRange, number> = {
  "24h": 24,
  "7d": 168,
  "30d": 720,
};

/** Mbit/s as MySpeed stores it; Gbit/s from 1000 (decimal). */
function speedParts(mbit: number, t: T, format: Format) {
  if (mbit >= 1000) {
    return {
      value: format.number(mbit / 1000, { maximumFractionDigits: 2 }),
      unit: t("unitGbit"),
    };
  }
  return {
    value: format.number(mbit, { maximumFractionDigits: mbit >= 100 ? 0 : 1 }),
    unit: t("unitMbit"),
  };
}

function speedText(mbit: number | null, t: T, format: Format): string {
  if (mbit === null) return "—";
  const { value, unit } = speedParts(mbit, t, format);
  return `${value} ${unit}`;
}

function pingText(ms: number | null, t: T, format: Format): string {
  if (ms === null) return "—";
  return `${format.number(ms, { maximumFractionDigits: 0 })} ${t("unitMs")}`;
}

/** The span the successful tests cover, when it is clearly short of the window. */
function shortCoverage(
  average: MyspeedAverage,
  t: T,
): { short: string; long: string } | null {
  if (average.sampleCount === 0) return null;
  if (
    !average.truncated &&
    average.coverageHours >= RANGE_HOURS[average.range] * 0.75
  ) {
    return null;
  }
  const short =
    average.coverageHours >= 48
      ? t("coverageDays", { count: Math.round(average.coverageHours / 24) })
      : t("coverageHours", { count: average.coverageHours });
  return { short, long: t("coverageNote", { span: short }) };
}

export function MyspeedWidget({ data }: { data: MyspeedPayload | null }) {
  const t = useTranslations("integrations.apps.myspeed");
  const format = useFormatter();
  const relativeTime = useWidgetRelativeTime();

  if (data === null) {
    return <IntegrationEmptyState app="MYSPEED" reason="not_configured" />;
  }

  const { latest } = data;
  const failures = data.averages.find((average) => average.failedCount > 0);
  const appLink = (
    <Link
      href={data.appUrl}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t("openApp")}
      title={t("openApp")}
      className="ml-auto shrink-0 rounded text-muted-foreground hover:text-foreground-900 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] focus-visible:outline-offset-2"
    >
      <Icon name="ri-external-link-line" aria-hidden />
    </Link>
  );

  if (latest === null) {
    return (
      <div className="flex h-full min-w-0 flex-col gap-2 text-xs">
        <p className="flex items-center gap-1.5 text-muted-foreground">
          {t("noTests")}
          {appLink}
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full min-w-0 flex-col gap-1.5 text-xs">
      <div className="grid grid-cols-3 gap-1.5">
        <LatestTile
          label={t("download")}
          {...unitParts(latest.downloadMbit, t, format)}
        />
        <LatestTile
          label={t("upload")}
          {...unitParts(latest.uploadMbit, t, format)}
        />
        <LatestTile
          label={t("ping")}
          value={
            latest.pingMs === null
              ? "—"
              : format.number(latest.pingMs, { maximumFractionDigits: 0 })
          }
          unit={t("unitMs")}
        />
      </div>

      <p className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
        {latest.failed && (
          <StatusPill tone="error">{t("lastFailed")}</StatusPill>
        )}
        <span className="truncate">
          {t("lastTest", { time: relativeTime(latest.at) })}
        </span>
        {data.running === true && (
          <StatusPill tone="info">{t("running")}</StatusPill>
        )}
        {data.paused === true && (
          <StatusPill tone="warning">{t("paused")}</StatusPill>
        )}
        {appLink}
      </p>

      <table className="hidden w-full table-fixed border-collapse text-left @[16rem]/widget:table">
        <caption className="sr-only">{t("averagesCaption")}</caption>
        {/* The columns line up with the tiles above, so the header is for
            screen readers only. */}
        <thead className="sr-only">
          <tr>
            <th scope="col">{t("average")}</th>
            <th scope="col">{t("download")}</th>
            <th scope="col">{t("upload")}</th>
            <th scope="col">{t("ping")}</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {data.averages.map((average) => {
            const coverage = shortCoverage(average, t);
            return (
              <tr
                key={average.range}
                className="border-t border-[var(--border-default)]"
              >
                <th
                  scope="row"
                  className="w-[30%] truncate py-0.5 font-normal text-foreground-500"
                  title={coverage?.long}
                >
                  {t(RANGE_KEYS[average.range])}
                  {coverage && (
                    <span className="text-muted-foreground">
                      <span aria-hidden> · {coverage.short}</span>
                      <span className="sr-only">, {coverage.long}</span>
                    </span>
                  )}
                </th>
                <td className="w-[27%] truncate py-0.5 text-right font-medium text-foreground-800">
                  {speedText(average.downloadMbit, t, format)}
                </td>
                <td className="w-[27%] truncate py-0.5 text-right font-medium text-foreground-800">
                  {speedText(average.uploadMbit, t, format)}
                </td>
                <td className="truncate py-0.5 text-right font-medium text-foreground-800">
                  {pingText(average.pingMs, t, format)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {data.history && (
        <History
          range={data.history.range}
          download={data.history.points.map((point) => point.downloadMbit)}
          upload={data.history.points.map((point) => point.uploadMbit)}
          t={t}
        />
      )}

      {failures && (
        <p className="mt-auto text-muted-foreground">
          {t("failedIn", {
            count: failures.failedCount,
            range: t(RANGE_KEYS[failures.range]),
          })}
        </p>
      )}
    </div>
  );
}

function unitParts(mbit: number | null, t: T, format: Format) {
  if (mbit === null) return { value: "—", unit: t("unitMbit") };
  return speedParts(mbit, t, format);
}

/**
 * A latest-test figure. Narrow tiles print the unit on a line of its own (the
 * tile is ~65 px wide); wider ones beside the value, saving a line of height.
 */
function LatestTile({
  label,
  value,
  unit,
}: {
  label: string;
  value: ReactNode;
  unit: string;
}) {
  return (
    <StatTile
      label={label}
      value={
        <>
          {value}
          <span className="hidden text-xs font-normal text-muted-foreground @[16rem]/widget:inline">
            {" "}
            {unit}
          </span>
        </>
      }
      hint={<span className="@[16rem]/widget:hidden">{unit}</span>}
      className="px-2"
    />
  );
}

function History({
  range,
  download,
  upload,
  t,
}: {
  range: MyspeedRange;
  download: number[];
  upload: number[];
  t: T;
}) {
  const rangeLabel = t(RANGE_KEYS[range]);
  return (
    <div className="hidden items-center gap-2 @[16rem]/widget:flex">
      {download.length < 2 ? (
        <p className="text-muted-foreground">{t("historyTooShort")}</p>
      ) : (
        <>
          <SparkCell
            label={t("download")}
            values={download}
            chartLabel={t("historyDownload", { range: rangeLabel })}
          />
          <SparkCell
            label={t("upload")}
            values={upload}
            chartLabel={t("historyUpload", { range: rangeLabel })}
            className="text-accent-500"
          />
        </>
      )}
    </div>
  );
}

function SparkCell({
  label,
  values,
  chartLabel,
  className,
}: {
  label: string;
  values: number[];
  chartLabel: string;
  className?: string;
}) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5">
      <span className="shrink-0 text-foreground-500">{label}</span>
      <Sparkline
        values={values}
        label={chartLabel}
        width={160}
        height={22}
        className={className ? `w-full ${className}` : "w-full"}
      />
    </div>
  );
}
