import { cn } from "@/lib/utils";

// A tiny inline line chart — queries per hour, speed over the last day. Plain
// SVG with no chart dependency: a tile needs a shape, not axes. Decorative
// unless `label` is given, in which case it is exposed as an image with that
// name; callers print the figure it summarises as text beside it either way.
export function Sparkline({
  values,
  label,
  width = 120,
  height = 28,
  className,
}: {
  values: readonly number[];
  label?: string;
  width?: number;
  height?: number;
  className?: string;
}) {
  const finite = values.filter((value) => Number.isFinite(value));
  if (finite.length < 2) return null;

  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const span = max - min || 1;
  const pad = 2;
  const stepX = (width - pad * 2) / (finite.length - 1);
  const points = finite.map((value, index) => {
    const x = pad + index * stepX;
    const y = pad + (1 - (value - min) / span) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("max-w-full text-primary-500", className)}
      preserveAspectRatio="none"
    >
      <polyline
        points={points.join(" ")}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
