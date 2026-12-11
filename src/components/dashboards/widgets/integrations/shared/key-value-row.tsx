import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

// A "label … value" line, value flush right. For the small facts a tile lists
// under its headline figures (version, uptime, queue size).
export function KeyValueRow({
  label,
  value,
  className,
}: {
  label: string;
  value: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-slot="key-value-row"
      className={cn(
        "flex items-baseline justify-between gap-3 text-xs",
        className,
      )}
    >
      <span className="shrink-0 text-foreground-500">{label}</span>
      <span className="min-w-0 truncate text-right font-medium text-foreground-800 tabular-nums">
        {value === "" || value === null || value === undefined ? "—" : value}
      </span>
    </div>
  );
}
