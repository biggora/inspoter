"use client";

import { useFormatter, useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { Icon } from "@/components/ui/icon";
import {
  IntegrationEmptyState,
  KeyValueRow,
  ListRow,
  ListRows,
  ProgressBar,
  StatTile,
  StatusPill,
} from "@/components/dashboards/widgets/integrations/shared";
import {
  etaParts,
  scaleBytes,
} from "@/lib/dashboards/integrations/qbittorrent/format";
import type {
  QbittorrentPayload,
  QbittorrentStateGroup,
  QbittorrentTorrent,
} from "@/lib/dashboards/integrations/qbittorrent/types";
import { cn } from "@/lib/utils";

// The qBittorrent tile. `data` is null while the widget has no connection yet.
//
// The frame is a width container (`@container/widget`) that scrolls vertically,
// so the content is ordered by importance: the two speeds, then the torrent
// counts — all a minimum-size tile shows — then the list and the footer. Wider
// tiles (`@lg/widget`) add size and ratio to each row and all-time totals and
// the connection state to the footer.

const GROUP_ICONS: Record<
  QbittorrentStateGroup,
  { icon: string; className: string }
> = {
  downloading: { icon: "ri-download-2-line", className: "text-primary-500" },
  stalledDownload: {
    icon: "ri-download-2-line",
    className: "text-muted-foreground",
  },
  queuedDownload: { icon: "ri-time-line", className: "text-muted-foreground" },
  checkingDownload: {
    icon: "ri-loop-right-line",
    className: "text-muted-foreground",
  },
  seeding: { icon: "ri-upload-2-line", className: "text-success-600" },
  stalledUpload: {
    icon: "ri-upload-2-line",
    className: "text-muted-foreground",
  },
  queuedUpload: { icon: "ri-time-line", className: "text-muted-foreground" },
  checkingUpload: {
    icon: "ri-loop-right-line",
    className: "text-muted-foreground",
  },
  checking: { icon: "ri-loop-right-line", className: "text-muted-foreground" },
  paused: { icon: "ri-stop-circle-line", className: "text-muted-foreground" },
  error: { icon: "ri-error-warning-line", className: "text-destructive" },
  moving: {
    icon: "ri-folder-transfer-line",
    className: "text-muted-foreground",
  },
  unknown: { icon: "ri-question-line", className: "text-muted-foreground" },
};

const DOWNLOADING = new Set<QbittorrentStateGroup>([
  "downloading",
  "stalledDownload",
  "queuedDownload",
]);

export function QbittorrentWidget({
  data,
}: {
  data: QbittorrentPayload | null;
}) {
  if (data === null) {
    return <IntegrationEmptyState app="QBITTORRENT" reason="not_configured" />;
  }
  return <QbittorrentTile data={data} />;
}

function useUnits() {
  const format = useFormatter();
  const t = useTranslations("integrations.apps.qbittorrent");
  const bytes = (value: number) => {
    const scaled = scaleBytes(value);
    return `${format.number(scaled.value, {
      maximumFractionDigits: scaled.digits,
      minimumFractionDigits: scaled.digits,
    })} ${scaled.unit}`;
  };
  return {
    bytes,
    speed: (value: number) => `${bytes(value)}/s`,
    optionalBytes: (value: number | null) =>
      value === null ? null : bytes(value),
    ratio: (value: number | null) =>
      value === null
        ? "∞"
        : format.number(value, {
            maximumFractionDigits: 2,
            minimumFractionDigits: 2,
          }),
    percent: (progress: number) =>
      format.number(progress, { style: "percent", maximumFractionDigits: 0 }),
    eta: (seconds: number) => {
      const { key, ...values } = etaParts(seconds);
      return t(`eta.${key}`, values);
    },
  };
}

function QbittorrentTile({ data }: { data: QbittorrentPayload }) {
  const t = useTranslations("integrations.apps.qbittorrent");
  const units = useUnits();
  const { counts } = data;

  return (
    <div
      data-slot="qbittorrent-widget"
      className="flex min-h-full flex-col gap-2"
    >
      <div className="grid grid-cols-2 gap-2">
        <StatTile
          label={t("download")}
          value={units.speed(data.downSpeed)}
          hint={
            data.downLimit === null
              ? undefined
              : t("limit", { value: units.speed(data.downLimit) })
          }
        />
        <StatTile
          label={t("upload")}
          value={units.speed(data.upSpeed)}
          hint={
            data.upLimit === null
              ? undefined
              : t("limit", { value: units.speed(data.upLimit) })
          }
        />
      </div>

      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span>{t("counts.downloading", { count: counts.downloading })}</span>
        <span>{t("counts.seeding", { count: counts.seeding })}</span>
        {counts.paused > 0 && (
          <span>{t("counts.paused", { count: counts.paused })}</span>
        )}
        {counts.errored > 0 && (
          <span className="font-medium text-destructive">
            {t("counts.errored", { count: counts.errored })}
          </span>
        )}
        {data.altSpeedActive && (
          <StatusPill tone="warning">{t("altSpeed")}</StatusPill>
        )}
      </p>

      {data.torrents !== null && <TorrentList data={data} />}

      {data.showFooter && <Footer data={data} />}

      <Link
        href={data.appUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="self-start rounded-md text-xs text-primary underline underline-offset-2 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] focus-visible:outline-offset-2"
      >
        {t("open")}
      </Link>
    </div>
  );
}

function TorrentList({ data }: { data: QbittorrentPayload }) {
  const t = useTranslations("integrations.apps.qbittorrent");
  const torrents = data.torrents ?? [];

  if (torrents.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        {data.counts.total === 0 ? t("emptyLibrary") : t("emptyFilter")}
      </p>
    );
  }

  const more = data.matchingCount - torrents.length;
  return (
    <div className="flex flex-col gap-1">
      <ListRows className="flex-none overflow-visible">
        {torrents.map((torrent) => (
          <TorrentRow key={torrent.hash} torrent={torrent} />
        ))}
      </ListRows>
      {more > 0 && (
        <p className="px-1.5 text-xs text-muted-foreground">
          {t("more", { count: more })}
        </p>
      )}
    </div>
  );
}

function TorrentRow({ torrent }: { torrent: QbittorrentTorrent }) {
  const t = useTranslations("integrations.apps.qbittorrent");
  const units = useUnits();
  const icon = GROUP_ICONS[torrent.group];
  const showEta = DOWNLOADING.has(torrent.group) && torrent.etaSeconds !== null;
  const speed =
    torrent.downSpeed > 0
      ? `↓ ${units.speed(torrent.downSpeed)}`
      : torrent.upSpeed > 0
        ? `↑ ${units.speed(torrent.upSpeed)}`
        : undefined;

  return (
    <ListRow
      leading={
        <Icon name={icon.icon} className={cn("text-sm", icon.className)} />
      }
      title={torrent.name}
      subtitle={
        <>
          {t(`group.${torrent.group}`)} · {units.percent(torrent.progress)}
          {showEta && (
            <> · {t("etaLabel", { eta: units.eta(torrent.etaSeconds ?? 0) })}</>
          )}
          <span className="hidden @lg/widget:inline">
            {" · "}
            {units.bytes(torrent.sizeBytes)} ·{" "}
            {t("ratioLabel", { ratio: units.ratio(torrent.ratio) })}
          </span>
        </>
      }
      trailing={speed}
    >
      <ProgressBar value={torrent.progress * 100} label={torrent.name} />
    </ListRow>
  );
}

function Footer({ data }: { data: QbittorrentPayload }) {
  const t = useTranslations("integrations.apps.qbittorrent");
  const units = useUnits();
  const pair = (down: number | null, up: number | null) =>
    down === null && up === null
      ? null
      : `↓ ${units.optionalBytes(down) ?? "—"} · ↑ ${units.optionalBytes(up) ?? "—"}`;

  return (
    <div className="mt-auto grid gap-x-4 gap-y-0.5 border-t border-[var(--border-default)] pt-2 @lg/widget:grid-cols-2">
      <KeyValueRow
        label={t("footer.ratio")}
        value={data.globalRatio === null ? null : units.ratio(data.globalRatio)}
      />
      <KeyValueRow
        label={t("footer.freeSpace")}
        value={units.optionalBytes(data.freeSpace)}
      />
      <KeyValueRow
        label={t("footer.session")}
        value={pair(data.sessionDownloaded, data.sessionUploaded)}
      />
      <KeyValueRow
        className="hidden @lg/widget:flex"
        label={t("footer.allTime")}
        value={pair(data.allTimeDownloaded, data.allTimeUploaded)}
      />
      {data.connectionStatus !== null && (
        <KeyValueRow
          className="hidden @lg/widget:flex"
          label={t("footer.connection")}
          value={t(`connection.${data.connectionStatus}`)}
        />
      )}
    </div>
  );
}
