"use client";

import { useFormatter, useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

// Stacked bars, one per bucket of AdGuard's window (oldest left): the blocked
// part at the base, the allowed part above it. Plain SVG — a tile needs the shape, the
// numbers are printed beside it. The accessible name carries the peak, so the
// colours are never the only carrier.
export function AdguardGraph({
  queries,
  blocked,
  height,
  className,
}: {
  queries: readonly number[];
  blocked: readonly number[];
  height: number;
  className?: string;
}) {
  const t = useTranslations("integrations.apps.adguard.graph");
  const format = useFormatter();
  if (queries.length === 0) return null;

  const max = Math.max(1, ...queries);
  const peak = queries.indexOf(Math.max(...queries));
  const peakBlocked = Math.min(blocked[peak] ?? 0, queries[peak]);
  const width = queries.length * 10;
  const label = t("label", {
    queries: format.number(queries[peak]),
    percent: format.number(
      queries[peak] > 0 ? peakBlocked / queries[peak] : 0,
      { style: "percent", maximumFractionDigits: 0 },
    ),
  });

  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className={cn("block w-full", className)}
      style={{ height }}
    >
      {queries.map((total, index) => {
        const stop = Math.min(blocked[index] ?? 0, total);
        const totalHeight = (total / max) * height;
        const blockedHeight = (stop / max) * height;
        const x = index * 10 + 1;
        return (
          <g key={index}>
            <rect
              x={x}
              width={8}
              y={height - totalHeight}
              height={totalHeight - blockedHeight}
              className="fill-primary-300"
            />
            <rect
              x={x}
              width={8}
              y={height - blockedHeight}
              height={blockedHeight}
              className="fill-[var(--error-text)]"
            />
          </g>
        );
      })}
    </svg>
  );
}
