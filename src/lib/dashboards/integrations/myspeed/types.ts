// The MySpeed widget's payload: what resolve() returns and the tile draws.
// Dependency-free (no server imports) because the client tile and
// src/lib/dashboards/widget-payloads.ts both import it.
//
// Speeds are Mbit/s (decimal), the unit MySpeed stores; ping is milliseconds.

/** The windows the tile averages over, and the history chart's range. */
export const MYSPEED_RANGES = ["24h", "7d", "30d"] as const;
export type MyspeedRange = (typeof MYSPEED_RANGES)[number];

/** One speed test. A failed test carries no figures, only the flag. */
export interface MyspeedResult {
  /** When the test ran (ISO). */
  at: string;
  failed: boolean;
  downloadMbit: number | null;
  uploadMbit: number | null;
  pingMs: number | null;
}

/** Arithmetic means of the successful tests inside one window. */
export interface MyspeedAverage {
  range: MyspeedRange;
  /** Successful tests inside the window. */
  sampleCount: number;
  /** Failed tests inside the window (never part of the means). */
  failedCount: number;
  /** null when `sampleCount` is 0. */
  downloadMbit: number | null;
  uploadMbit: number | null;
  pingMs: number | null;
  /**
   * Hours from the oldest successful test in the window to now — shorter than
   * the window when the app was failing or new, so the tile can say "based on
   * the last 4 days" instead of passing a short average off as a full one.
   */
  coverageHours: number;
  /** The 1000-row page ended inside the window: older tests were not read. */
  truncated: boolean;
}

/** One point of the history chart: the mean of the successful tests in a bucket. */
export interface MyspeedHistoryPoint {
  at: string;
  downloadMbit: number;
  uploadMbit: number;
}

export interface MyspeedPayload {
  /** The newest test, failed or not; null when no test has ever run. */
  latest: MyspeedResult | null;
  /** 24 h, 7 d, 30 d — in that order. */
  averages: MyspeedAverage[];
  /** Oldest first, over the widget's range; null when the chart is turned off. */
  history: { range: MyspeedRange; points: MyspeedHistoryPoint[] } | null;
  /** Scheduled tests are paused / one is running; null when the app does not say. */
  paused: boolean | null;
  running: boolean | null;
  /** The app's own page, for the browser. */
  appUrl: string;
}
