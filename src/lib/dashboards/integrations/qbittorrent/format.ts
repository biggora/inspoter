// Client-safe number helpers for the qBittorrent tile. Dependency-free; the
// tile formats the scaled number with the active locale and the units stay the
// universal abbreviations the rest of InSpotter prints (1024-based, "MB").

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB"] as const;

export interface ScaledBytes {
  value: number;
  unit: (typeof BYTE_UNITS)[number];
  /** Fraction digits worth printing: none for bytes and for values ≥ 100. */
  digits: 0 | 1;
}

export function scaleBytes(bytes: number): ScaledBytes {
  let value = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  let index = 0;
  while (value >= 1024 && index < BYTE_UNITS.length - 1) {
    value /= 1024;
    index++;
  }
  return {
    value,
    unit: BYTE_UNITS[index],
    digits: index === 0 || value >= 100 ? 0 : 1,
  };
}

export type EtaParts =
  | { key: "days"; days: number; hours: number }
  | { key: "hours"; hours: number; minutes: number }
  | { key: "minutes"; minutes: number }
  | { key: "seconds"; seconds: number };

/** The two most significant units of a duration in seconds. */
export function etaParts(totalSeconds: number): EtaParts {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (days > 0) return { key: "days", days, hours };
  if (hours > 0) return { key: "hours", hours, minutes };
  if (minutes > 0) return { key: "minutes", minutes };
  return { key: "seconds", seconds };
}
