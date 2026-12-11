import type {
  MyspeedRawTest,
  MyspeedStatus,
} from "@/lib/dashboards/integrations/myspeed/client";
import {
  MYSPEED_RANGES,
  type MyspeedAverage,
  type MyspeedHistoryPoint,
  type MyspeedPayload,
  type MyspeedRange,
  type MyspeedResult,
} from "@/lib/dashboards/integrations/myspeed/types";

// Rows -> payload. Pure (takes `now`), so windows and averages are tested
// without a clock or a network. The rows are the shared cached list; each
// widget's own range and chart switch are applied here, after the cache.

const HOUR_MS = 3_600_000;

export const RANGE_HOURS: Record<MyspeedRange, number> = {
  "24h": 24,
  "7d": 24 * 7,
  "30d": 24 * 30,
};

/** At most this many chart points, whatever the test schedule. */
export const MAX_HISTORY_POINTS = 120;

interface Test {
  atMs: number;
  failed: boolean;
  download: number;
  upload: number;
  /** null when the app stored none (a failed or NaN ping). */
  ping: number | null;
}

const isSpeed = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

/**
 * One row, or null when it has no usable date. A row is failed when it says so
 * (`error`) or its figures are not real speeds: MySpeed stores a failed test as
 * -1 / -1 / -1, and a broken provider has produced NaN (null in JSON).
 */
function toTest(row: MyspeedRawTest): Test | null {
  const atMs =
    typeof row.created === "string" ? Date.parse(row.created) : Number.NaN;
  if (!Number.isFinite(atMs)) return null;
  const failed =
    (row.error !== undefined && row.error !== null) ||
    !isSpeed(row.download) ||
    !isSpeed(row.upload);
  return {
    atMs,
    failed,
    download: failed ? 0 : (row.download as number),
    upload: failed ? 0 : (row.upload as number),
    ping: !failed && isSpeed(row.ping) ? row.ping : null,
  };
}

const mean = (values: number[]): number | null =>
  values.length === 0
    ? null
    : values.reduce((sum, value) => sum + value, 0) / values.length;

function toResult(test: Test): MyspeedResult {
  return {
    at: new Date(test.atMs).toISOString(),
    failed: test.failed,
    downloadMbit: test.failed ? null : test.download,
    uploadMbit: test.failed ? null : test.upload,
    pingMs: test.ping,
  };
}

function average(
  tests: Test[],
  range: MyspeedRange,
  nowMs: number,
  pageFull: boolean,
): MyspeedAverage {
  const startMs = nowMs - RANGE_HOURS[range] * HOUR_MS;
  const inWindow = tests.filter((test) => test.atMs >= startMs);
  const ok = inWindow.filter((test) => !test.failed);
  const pings = ok.flatMap((test) => (test.ping === null ? [] : [test.ping]));
  // `tests` is oldest first, so the first successful one is the oldest.
  const oldestOk = ok[0]?.atMs;
  return {
    range,
    sampleCount: ok.length,
    failedCount: inWindow.length - ok.length,
    downloadMbit: mean(ok.map((test) => test.download)),
    uploadMbit: mean(ok.map((test) => test.upload)),
    pingMs: mean(pings),
    coverageHours:
      oldestOk === undefined
        ? 0
        : Math.min(
            RANGE_HOURS[range],
            Math.max(0, Math.ceil((nowMs - oldestOk) / HOUR_MS)),
          ),
    // The page held every row it could and its oldest row is inside the window:
    // older tests of this window exist but were not read.
    truncated: pageFull && tests.length > 0 && tests[0].atMs >= startMs,
  };
}

/** Bucket means of the successful tests over the range, oldest first. */
function history(
  tests: Test[],
  range: MyspeedRange,
  nowMs: number,
): MyspeedHistoryPoint[] {
  const spanMs = RANGE_HOURS[range] * HOUR_MS;
  const startMs = nowMs - spanMs;
  const bucketMs = spanMs / MAX_HISTORY_POINTS;
  const buckets = new Map<number, Test[]>();
  for (const test of tests) {
    if (test.failed || test.atMs < startMs || test.atMs > nowMs) continue;
    const index = Math.min(
      MAX_HISTORY_POINTS - 1,
      Math.floor((test.atMs - startMs) / bucketMs),
    );
    const bucket = buckets.get(index);
    if (bucket) bucket.push(test);
    else buckets.set(index, [test]);
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, bucket]) => ({
      at: new Date(bucket[bucket.length - 1].atMs).toISOString(),
      downloadMbit: mean(bucket.map((test) => test.download)) ?? 0,
      uploadMbit: mean(bucket.map((test) => test.upload)) ?? 0,
    }));
}

export function buildPayload(
  rows: readonly MyspeedRawTest[],
  status: MyspeedStatus | null,
  options: {
    range: MyspeedRange;
    showChart: boolean;
    appUrl: string;
    /** The number of rows asked for: a page this full may be cut short. */
    rowLimit: number;
  },
  now: Date,
): MyspeedPayload {
  const nowMs = now.getTime();
  const tests = rows
    .map(toTest)
    .filter((test): test is Test => test !== null)
    .sort((a, b) => a.atMs - b.atMs);
  const pageFull = rows.length >= options.rowLimit;
  const newest = tests[tests.length - 1];

  return {
    latest: newest ? toResult(newest) : null,
    averages: MYSPEED_RANGES.map((range) =>
      average(tests, range, nowMs, pageFull),
    ),
    history: options.showChart
      ? { range: options.range, points: history(tests, options.range, nowMs) }
      : null,
    paused: status?.paused ?? null,
    running: status?.running ?? null,
    appUrl: options.appUrl,
  };
}
