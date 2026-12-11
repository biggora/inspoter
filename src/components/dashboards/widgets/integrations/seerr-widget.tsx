"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { Icon } from "@/components/ui/icon";
import { useWidgetRelativeTime } from "@/components/dashboards/widgets/use-widget-time";
import {
  IntegrationEmptyState,
  ListRow,
  ListRows,
  StatTile,
  StatTileGrid,
  StatusPill,
  type StatusPillTone,
} from "@/components/dashboards/widgets/integrations/shared";
import {
  posterSrc,
  type SeerrBadge,
  type SeerrCountField,
  type SeerrCounts,
  type SeerrPayload,
  type SeerrRequestItem,
} from "@/lib/dashboards/integrations/seerr/types";

// The Seerr tile: the chosen request counts on top, the newest requests below
// (poster, title and year, who asked and when, one combined state). Width is
// read with the frame's @container/widget queries. The content keeps its
// natural height and the frame's body scrolls it as a whole: at the minimum
// 3×2 the counts alone fill the body, and a list squeezed into the leftover
// height would be an unreachable nested scroll area. `data` is null while no
// connection is chosen.

const BADGE_TONES: Record<SeerrBadge, StatusPillTone> = {
  pending: "warning",
  declined: "neutral",
  failed: "error",
  downloading: "info",
  processing: "info",
  partial: "info",
  available: "success",
  approved: "info",
  removed: "neutral",
  unknown: "neutral",
};

/** The `completed` cell shows `available` on Overseerr, which has no such count. */
function countCell(
  field: SeerrCountField,
  counts: SeerrCounts,
): { label: SeerrCountField; value: number } {
  if (field === "completed" && counts.completed === null) {
    return { label: "available", value: counts.available };
  }
  return { label: field, value: counts[field] ?? 0 };
}

function Poster({ path }: { path: string | null }) {
  const [failed, setFailed] = useState(false);
  const frame = "h-8 w-[22px] rounded-sm";
  if (path === null || failed) {
    return (
      <span
        className={`flex items-center justify-center bg-muted text-muted-foreground ${frame}`}
      >
        <Icon name="ri-film-line" aria-hidden />
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={posterSrc(path)}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      className={`object-cover ${frame}`}
      onError={() => setFailed(true)}
    />
  );
}

function RequestRow({
  item,
  showPoster,
}: {
  item: SeerrRequestItem;
  showPoster: boolean;
}) {
  const t = useTranslations("integrations.apps.seerr");
  const relativeTime = useWidgetRelativeTime();
  const title =
    item.title ??
    t(item.mediaType === "movie" ? "untitledMovie" : "untitledSeries", {
      id: item.tmdbId,
    });
  const when = item.requestedAt ? relativeTime(item.requestedAt) : null;
  const subtitle = [
    item.requester ? t("requestedBy", { name: item.requester }) : null,
    when,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <ListRow
      leading={showPoster ? <Poster path={item.posterPath} /> : undefined}
      title={
        <Link
          href={item.href}
          target="_blank"
          rel="noopener noreferrer"
          className="hover:underline"
        >
          {title}
          {item.year !== null && (
            <span className="text-muted-foreground"> ({item.year})</span>
          )}
        </Link>
      }
      subtitle={subtitle || undefined}
      trailing={
        <span className="flex items-center gap-1">
          {item.is4k && <StatusPill tone="neutral">{t("is4k")}</StatusPill>}
          <StatusPill tone={BADGE_TONES[item.badge]}>
            {t(`badge.${item.badge}`)}
          </StatusPill>
        </span>
      }
    />
  );
}

function isCounts(value: SeerrPayload["counts"]): value is SeerrCounts {
  return value !== null && value !== "unavailable";
}

function Notice({ children }: { children: string }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

export function SeerrWidget({ data }: { data: SeerrPayload | null }) {
  const t = useTranslations("integrations.apps.seerr");
  if (data === null) {
    return <IntegrationEmptyState app="SEERR" reason="not_configured" />;
  }

  const { counts, openIssues, requests } = data;
  if (counts === null && openIssues === null && requests === null) {
    return <Notice>{t("nothingSelected")}</Notice>;
  }

  const shown = Array.isArray(requests) ? requests.length : 0;
  const more =
    data.requestsTotal !== null ? Math.max(0, data.requestsTotal - shown) : 0;

  return (
    <div className="flex flex-col gap-2">
      {counts === "unavailable" && <Notice>{t("countsUnavailable")}</Notice>}
      {(isCounts(counts) || openIssues !== null) && (
        <StatTileGrid>
          {isCounts(counts) &&
            data.countFields.map((field) => {
              const cell = countCell(field, counts);
              return (
                <StatTile
                  key={field}
                  label={t(`count.${cell.label}`)}
                  value={cell.value}
                />
              );
            })}
          {openIssues !== null && (
            <StatTile
              label={t("issuesOpen")}
              value={openIssues === "unavailable" ? "—" : openIssues}
            />
          )}
        </StatTileGrid>
      )}

      {requests === "unavailable" && (
        <Notice>{t("requestsUnavailable")}</Notice>
      )}
      {Array.isArray(requests) && requests.length === 0 && (
        <Notice>{t("empty")}</Notice>
      )}
      {Array.isArray(requests) && requests.length > 0 && (
        <ListRows className="flex-none overflow-visible @2xl/widget:grid @2xl/widget:auto-rows-min @2xl/widget:grid-cols-2">
          {requests.map((item) => (
            <RequestRow
              key={item.id}
              item={item}
              showPoster={data.showPosters}
            />
          ))}
        </ListRows>
      )}
      {more > 0 && (
        <Link
          href={`${data.appUrl}/requests`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs text-muted-foreground hover:underline"
        >
          {t("moreCount", { count: more })}
        </Link>
      )}
    </div>
  );
}
