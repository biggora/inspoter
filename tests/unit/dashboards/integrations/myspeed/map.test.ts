import { describe, expect, it } from "vitest";

import {
  buildPayload,
  MAX_HISTORY_POINTS,
} from "@/lib/dashboards/integrations/myspeed/map";
import type { MyspeedRange } from "@/lib/dashboards/integrations/myspeed/types";
import { failedRow, goodRow, NOW, type Row } from "./fixtures";

// The pure rows -> payload step: windows, means, failures and the chart, with a
// fixed `now` and no network.

const build = (
  rows: Row[],
  options: Partial<{
    range: MyspeedRange;
    showChart: boolean;
    rowLimit: number;
  }> = {},
) =>
  buildPayload(
    rows,
    null,
    {
      range: "24h",
      showChart: true,
      appUrl: "http://myspeed.lan",
      rowLimit: 1000,
      ...options,
    },
    NOW,
  );

describe("buildPayload", () => {
  it("takes the newest row as the latest test, whatever the input order", () => {
    const payload = build([
      goodRow(30, 100, 10, 5),
      goodRow(2, 300, 30, 7),
      goodRow(10, 200, 20, 6),
    ]);
    expect(payload.latest).toEqual({
      at: "2026-12-11T10:00:00.000Z",
      failed: false,
      downloadMbit: 300,
      uploadMbit: 30,
      pingMs: 7,
    });
  });

  it("reports a failed latest test without figures", () => {
    const payload = build([failedRow(1), goodRow(4, 300, 30, 7)]);
    expect(payload.latest).toEqual({
      at: "2026-12-11T11:00:00.000Z",
      failed: true,
      downloadMbit: null,
      uploadMbit: null,
      pingMs: null,
    });
  });

  it("averages each window over its own successful tests only", () => {
    const payload = build([
      goodRow(1, 100, 10, 10), // 24 h, 7 d, 30 d
      failedRow(2), // counted, not averaged
      goodRow(48, 200, 20, 20), // 7 d, 30 d
      goodRow(24 * 20, 600, 60, 60), // 30 d
      goodRow(24 * 31, 9999, 999, 999), // outside every window
    ]);
    const [day, week, month] = payload.averages;

    expect(day).toMatchObject({
      range: "24h",
      sampleCount: 1,
      failedCount: 1,
      downloadMbit: 100,
      uploadMbit: 10,
      pingMs: 10,
      coverageHours: 1,
    });
    expect(week).toMatchObject({
      range: "7d",
      sampleCount: 2,
      failedCount: 1,
      downloadMbit: 150,
      uploadMbit: 15,
      pingMs: 15,
      coverageHours: 48,
    });
    expect(month).toMatchObject({
      range: "30d",
      sampleCount: 3,
      downloadMbit: 300,
      uploadMbit: 30,
      pingMs: 30,
      coverageHours: 480,
    });
  });

  it("gives empty windows null means and no coverage", () => {
    const payload = build([]);
    expect(payload.latest).toBeNull();
    for (const average of payload.averages) {
      expect(average).toMatchObject({
        sampleCount: 0,
        failedCount: 0,
        downloadMbit: null,
        uploadMbit: null,
        pingMs: null,
        coverageHours: 0,
        truncated: false,
      });
    }
    expect(payload.history).toEqual({ range: "24h", points: [] });
  });

  it("gives a window of failures only null means and its failure count", () => {
    const payload = build([failedRow(1), failedRow(4), failedRow(7)]);
    expect(payload.averages[0]).toMatchObject({
      sampleCount: 0,
      failedCount: 3,
      downloadMbit: null,
      pingMs: null,
    });
    expect(payload.history?.points).toEqual([]);
  });

  it("tolerates -1, null and NaN figures and rows without a usable date", () => {
    const payload = build([
      goodRow(1, 100, 10, null), // a test whose ping came out NaN -> null
      { ...goodRow(2, -1, 10, 5) }, // -1 without an error text is still failed
      { ...goodRow(3, 100, 10, 5), download: null },
      { ...goodRow(4, 100, 10, 5), created: "not a date" },
      { ...goodRow(5, 100, 10, 5), created: undefined as unknown as string },
    ]);
    expect(payload.averages[0]).toMatchObject({
      sampleCount: 1,
      failedCount: 2,
      downloadMbit: 100,
      pingMs: null,
    });
    expect(payload.latest?.pingMs).toBeNull();
    expect(payload.latest?.failed).toBe(false);
  });

  it("marks a window truncated when the full page ends inside it", () => {
    // 3 rows asked, 3 returned, the oldest 5 h ago: older tests exist unread.
    const rows = [
      goodRow(1, 1, 1, 1),
      goodRow(3, 1, 1, 1),
      goodRow(5, 1, 1, 1),
    ];
    const payload = build(rows, { rowLimit: 3 });
    expect(payload.averages.map((a) => a.truncated)).toEqual([
      true,
      true,
      true,
    ]);
    // A page that was not full read everything there was.
    expect(build(rows, { rowLimit: 4 }).averages[2].truncated).toBe(false);
  });

  it("builds the chart from bucket means of successful tests, oldest first", () => {
    const payload = build(
      [
        goodRow(1, 100, 10, 1),
        failedRow(2),
        goodRow(5, 300, 30, 1),
        goodRow(30, 999, 99, 1), // outside the 24 h range
      ],
      { range: "24h" },
    );
    expect(payload.history).toEqual({
      range: "24h",
      points: [
        { at: "2026-12-11T07:00:00.000Z", downloadMbit: 300, uploadMbit: 30 },
        { at: "2026-12-11T11:00:00.000Z", downloadMbit: 100, uploadMbit: 10 },
      ],
    });
  });

  it("caps the chart at 120 points on a dense schedule", () => {
    // A test every 5 minutes for 30 days.
    const rows = Array.from({ length: 30 * 24 * 12 }, (_, i) =>
      goodRow(i / 12, 100 + (i % 7), 10, 5),
    );
    const payload = build(rows, { range: "30d", rowLimit: 100_000 });
    expect(payload.history?.points.length).toBe(MAX_HISTORY_POINTS);
  });

  it("leaves the chart out when it is turned off", () => {
    expect(build([goodRow(1, 1, 1, 1)], { showChart: false }).history).toBe(
      null,
    );
  });

  it("passes the status flags through, or null without them", () => {
    const rows = [goodRow(1, 1, 1, 1)];
    const options = {
      range: "24h" as const,
      showChart: false,
      appUrl: "x",
      rowLimit: 1000,
    };
    expect(
      buildPayload(rows, { paused: true, running: false }, options, NOW),
    ).toMatchObject({ paused: true, running: false });
    expect(buildPayload(rows, null, options, NOW)).toMatchObject({
      paused: null,
      running: null,
    });
  });
});
