import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

// A small coloured state label — "Downloading", "Paused", "Available". The
// wording is the caller's (a translated string): unlike StatusIndicator, whose
// vocabulary is the app's own up/down states, an app's states are the app's.
// Colour is never the only carrier — the label is always printed.
export type StatusPillTone =
  "success" | "warning" | "error" | "info" | "neutral";

const VARIANTS = {
  success: "success",
  warning: "warning",
  error: "error",
  info: "info",
  neutral: "secondary",
} as const;

export function StatusPill({
  tone,
  children,
  className,
}: {
  tone: StatusPillTone;
  children: string;
  className?: string;
}) {
  return (
    <Badge variant={VARIANTS[tone]} className={cn("shrink-0", className)}>
      {children}
    </Badge>
  );
}
