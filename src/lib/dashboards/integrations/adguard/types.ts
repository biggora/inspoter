// The AdGuard Home widget's payload: what resolve() returns and the tile draws.
// Dependency-free (no server imports) because the client tile and
// src/lib/dashboards/widget-payloads.ts both import it.

/** The time window a widget asks for; "instance" is AdGuard's own retention. */
export const ADGUARD_RANGES = ["instance", "24h", "7d", "30d"] as const;
export type AdguardRange = (typeof ADGUARD_RANGES)[number];

export interface AdguardTopEntry {
  /** A domain or a client id — third-party text, rendered as text only. */
  name: string;
  count: number;
  /** Share of its own list's population (0–1); null when that is 0. */
  share: number | null;
}

export interface AdguardTotals {
  queries: number;
  /** Filter rules + Safe Browsing + Parental control. Safe Search is not a block. */
  blocked: number;
  blockedByFilter: number;
  blockedSafeBrowsing: number;
  blockedParental: number;
  safeSearchEnforced: number;
  /** 0–100; null when there were no queries. */
  blockedPercent: number | null;
  /** null when there were no queries. */
  avgProcessingMs: number | null;
}

export interface AdguardPayload {
  version: string | null;
  protection: {
    enabled: boolean;
    /** Remaining ms of a temporary pause; null when not paused. */
    pausedForMs: number | null;
  };
  /** False when statistics are turned off in AdGuard Home. */
  statsEnabled: boolean;
  /** The window the response really covers — never the requested one. */
  window: { unit: "hours" | "days"; points: number };
  /** A range was asked for, but the server could only give its own window. */
  windowFallback: boolean;
  totals: AdguardTotals;
  /** Oldest → newest, one entry per bucket; null when the graph is off. */
  series: { queries: number[]; blocked: number[] } | null;
  /** Each list is null when the widget does not show it. */
  topBlocked: AdguardTopEntry[] | null;
  topQueried: AdguardTopEntry[] | null;
  topClients: AdguardTopEntry[] | null;
  /** The AdGuard Home web interface, as a browser can open it. */
  link: string;
}
