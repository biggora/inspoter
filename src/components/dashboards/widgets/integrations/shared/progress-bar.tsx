import { cn } from "@/lib/utils";

// A continuous progress bar — a download, a quota. Taken is the primary colour,
// the rest the accent one, the same pairing UsageMeter uses for capacity
// (src/components/ui/usage-meter.tsx), so the two never disagree about which
// half is "used". Unlike the segmented meter this one is for a *task* that moves
// toward 100, so it carries the progressbar role and an accessible name.
export function ProgressBar({
  value,
  label,
  className,
}: {
  /** Percentage 0–100; values outside the range are clamped. */
  value: number;
  /** The accessible name — what is progressing ("Ubuntu 24.04.iso"). */
  label: string;
  className?: string;
}) {
  const clamped = Math.min(
    100,
    Math.max(0, Number.isFinite(value) ? value : 0),
  );
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
      className={cn(
        "h-1.5 w-full overflow-hidden rounded-full bg-accent-500",
        className,
      )}
    >
      <div
        className="h-full rounded-full bg-primary-500"
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}
