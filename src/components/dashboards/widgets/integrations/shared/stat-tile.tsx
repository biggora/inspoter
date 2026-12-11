import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

// A single headline figure with its label — "Blocked today · 12 840". The tile
// of a dashboard widget is mostly a row or a grid of these.
export function StatTile({
  label,
  value,
  hint,
  className,
}: {
  label: string;
  /** Already formatted; the tile does no number formatting of its own. */
  value: ReactNode;
  /** A secondary line under the value: a delta, a unit, a percentage. */
  hint?: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-slot="stat-tile"
      className={cn(
        "flex min-w-0 flex-col gap-0.5 rounded-lg border border-[var(--border-default)] px-2.5 py-2",
        className,
      )}
    >
      <span className="truncate text-xs text-foreground-500">{label}</span>
      <span className="truncate font-heading text-lg leading-tight font-semibold text-foreground-900 tabular-nums">
        {value}
      </span>
      {hint !== undefined && (
        <span className="truncate text-xs text-muted-foreground tabular-nums">
          {hint}
        </span>
      )}
    </div>
  );
}

/** A responsive row of StatTiles that wraps by the tile's own width. */
export function StatTileGrid({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-2 @md/widget:grid-cols-3 @2xl/widget:grid-cols-4",
        className,
      )}
    >
      {children}
    </div>
  );
}
