import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

// One compact row of a tile's list — a download, a request, an indexer. Leading
// slot (icon, poster, status dot), a title with an optional subtitle, and a
// trailing slot (size, time, pill). Renders an <li>; wrap rows in <ListRows>.
export function ListRow({
  title,
  subtitle,
  leading,
  trailing,
  children,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  /** Extra content under the title line, e.g. a ProgressBar. */
  children?: ReactNode;
  className?: string;
}) {
  return (
    <li
      data-slot="list-row"
      className={cn(
        "flex min-w-0 items-center gap-2 px-1.5 py-1 text-xs",
        className,
      )}
    >
      {leading !== undefined && <span className="shrink-0">{leading}</span>}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-foreground-800">{title}</span>
        {subtitle !== undefined && (
          <span className="truncate text-muted-foreground">{subtitle}</span>
        )}
        {children}
      </span>
      {trailing !== undefined && (
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {trailing}
        </span>
      )}
    </li>
  );
}

export function ListRows({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <ul
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-0.5 overflow-auto",
        className,
      )}
    >
      {children}
    </ul>
  );
}
