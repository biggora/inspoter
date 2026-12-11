"use client";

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
// The tile only knows its width (`@container/widget`), so content is ordered by
// importance and the extras are gated by width:
//   - always: the latest test (download, upload, ping) and when it ran;
//   - from 20rem (a default 4-column tile): the 24 h / 7 d / 30 d averages and,
//     when the chart is on, download and upload sparklines over the range.
// A tile that is short for its content scrolls, as every widget body does.

type T = ReturnType<typeof useTranslations<"integrations.apps.myspeed">>;
type Format = ReturnType<typeof useFormatter>;

const RANGE_KEYS = {
  "24h": "range24h",
  "7d": "range7d",
  "30d": "range30d",
} as const satisfies Record<MyspeedRange, string>;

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

/** "last 4 d" when the successful tests cover clearly less than the window. */
function coverageNote(average: MyspeedAverage, t: T): string | null {
  const windowHours = { "24h": 24, "7d": 168, "30d": 720 }[average.range];
  if (average.sampleCount === 0) return null;
  if (!average.truncated && average.coverageHours >= windowHours * 0.75) {
    return null;
  }
  return average.coverageHours >= 48
    ? t("coverageDays", { count: Math.round(average.coverageHours / 24) })
    : t("coverageHours", { count: average.coverageHours });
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

  return (
    <div className="flex h-full min-w-0 flex-col gap-2 text-xs">
      {latest === null ? (
        <p className="text-muted-foreground">{t("noTests")}</p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-1.5">
            <LatestTile
              label={t("download")}
              mbit={latest.downloadMbit}
              t={t}
              format={format}
            />
            <LatestTile
              label={t("upload")}
              mbit={latest.uploadMbit}
              t={t}
              format={format}
            />
            <StatTile
              label={t("ping")}
              value={
                latest.pingMs === null
                  ? "—"
                  : format.number(latest.pingMs, { maximumFractionDigits: 0 })
              }
              hint={t("unitMs")}
              className="px-2"
            />
          </div>
          <p className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
            {latest.failed && (
              <StatusPill tone="error">{t("lastFailed")}</StatusPill>
            )}
            <span>{t("lastTest", { time: relativeTime(latest.at) })}</span>
            {data.running === true && (
              <StatusPill tone="info">{t("running")}</StatusPill>
            )}
            {data.paused === true && (
              <StatusPill tone="warning">{t("paused")}</StatusPill>
            )}
          </p>
        </>
      )}

      {latest !== null && (
        <table className="hidden w-full table-fixed border-collapse text-left @[20rem]/widget:table">
          <caption className="sr-only">{t("averagesCaption")}</caption>
          <thead>
            <tr className="text-foreground-500">
              <th scope="col" className="w-1/4 pb-0.5 font-normal">
                {t("average")}
              </th>
              <th scope="col" className="pb-0.5 text-right font-normal">
                {t("download")}
              </th>
              <th scope="col" className="pb-0.5 text-right font-normal">
                {t("upload")}
              </th>
              <th scope="col" className="w-1/5 pb-0.5 text-right font-normal">
                {t("ping")}
              </th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {data.averages.map((average) => {
              const note = coverageNote(average, t);
              return (
                <tr
                  key={average.range}
                  className="border-t border-[var(--border-default)]"
                >
                  <th
                    scope="row"
                    className="truncate py-0.5 font-normal text-foreground-500"
                  >
                    {t(RANGE_KEYS[average.range])}
                    {note && (
                      <span className="block truncate text-[0.625rem] text-muted-foreground">
                        {note}
                      </span>
                    )}
                  </th>
                  <td className="truncate py-0.5 text-right font-medium text-foreground-800">
                    {speedText(average.downloadMbit, t, format)}
                  </td>
                  <td className="truncate py-0.5 text-right font-medium text-foreground-800">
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
      )}

      {data.history && latest !== null && (
        <History
          range={data.history.range}
          download={data.history.points.map((point) => point.downloadMbit)}
          upload={data.history.points.map((point) => point.uploadMbit)}
          t={t}
        />
      )}

      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-muted-foreground">
        {failures ? (
          <span>
            {t("failedIn", {
              count: failures.failedCount,
              range: t(RANGE_KEYS[failures.range]),
            })}
          </span>
        ) : (
          <span />
        )}
        <Link
          href={data.appUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline"
        >
          {t("openApp")}
          <Icon name="ri-external-link-line" aria-hidden />
        </Link>
      </div>
    </div>
  );
}

function LatestTile({
  label,
  mbit,
  t,
  format,
}: {
  label: string;
  mbit: number | null;
  t: T;
  format: Format;
}) {
  const parts = mbit === null ? null : speedParts(mbit, t, format);
  return (
    <StatTile
      label={label}
      value={parts?.value ?? "—"}
      hint={parts?.unit ?? t("unitMbit")}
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
    <div className="hidden flex-col gap-1 @[20rem]/widget:flex">
      {download.length < 2 ? (
        <p className="text-muted-foreground">{t("historyTooShort")}</p>
      ) : (
        <>
          <SparkRow
            label={t("download")}
            values={download}
            chartLabel={t("historyDownload", { range: rangeLabel })}
          />
          <SparkRow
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

function SparkRow({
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
    <div className="flex items-center gap-2">
      <span className="w-16 shrink-0 truncate text-foreground-500">
        {label}
      </span>
      <Sparkline
        values={values}
        label={chartLabel}
        width={240}
        height={24}
        className={className ? `w-full ${className}` : "w-full"}
      />
    </div>
  );
}
