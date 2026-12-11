import { describe, expect, it } from "vitest";

import {
  calendarWindow,
  mapDisk,
  mapHealth,
  mapQueue,
  mapQueueStatus,
  mapUpcoming,
  queueState,
  reduceLibrary,
} from "@/lib/dashboards/integrations/servarr/mappers";
import {
  CALENDAR,
  DISKSPACE,
  HEALTH,
  LIBRARY,
  LIDARR_QUEUE,
  NOW,
  QUEUE_STATUS,
  RADARR_QUEUE,
  SONARR_QUEUE,
} from "./fixtures";

describe("mapHealth", () => {
  it("counts by type, lists errors first and shows the app's text as-is", () => {
    const summary = mapHealth([
      ...HEALTH,
      {
        source: "DownloadClientCheck",
        type: "error",
        message: "x".repeat(300),
      },
      { source: "Ignored", type: "ok", message: "fine" },
    ]);
    expect(summary).toMatchObject({ errors: 1, warnings: 1, notices: 1 });
    expect(summary.items.map((item) => item.type)).toEqual([
      "error",
      "warning",
      "notice",
    ]);
    expect(summary.items[0].message).toHaveLength(200);
    expect(summary.items[1].message).toContain("ExampleTracker");
    expect(JSON.stringify(summary)).not.toContain("wiki.servarr.com");
  });

  it("is all zeros for a healthy app", () => {
    expect(mapHealth([])).toEqual({
      errors: 0,
      warnings: 0,
      notices: 0,
      items: [],
    });
  });
});

describe("mapQueueStatus", () => {
  it("raises attention from matched and unknown items", () => {
    expect(mapQueueStatus(QUEUE_STATUS.radarr)).toEqual({
      queued: 5,
      attention: "warning",
    });
    expect(mapQueueStatus(QUEUE_STATUS.lidarr).attention).toBe("error");
    expect(mapQueueStatus(QUEUE_STATUS.sonarr).attention).toBe("none");
  });
});

describe("queueState", () => {
  it.each([
    [{ trackedDownloadState: "importBlocked" }, "importing", "warning"],
    [{ trackedDownloadState: "importPending" }, "importing", "none"],
    [{ trackedDownloadState: "failedPending" }, "failed", "error"],
    [{ status: "downloading" }, "downloading", "none"],
    [{ status: "delay" }, "queued", "none"],
    [{ status: "paused" }, "paused", "none"],
    [{ status: "warning" }, "queued", "warning"],
    [{ status: "downloadClientUnavailable" }, "other", "error"],
    [{ status: "queued", trackedDownloadStatus: "error" }, "queued", "error"],
    [{ status: "fallback" }, "other", "none"],
  ])("maps %j to %s / %s", (raw, state, attention) => {
    expect(queueState(raw)).toEqual({ state, attention });
  });
});

describe("mapQueue", () => {
  it("maps Radarr records: media title, progress, ETA, messages", () => {
    const queue = mapQueue("radarr", RADARR_QUEUE, 10);
    // Downloading, importing, queued, paused; the app's order within a state.
    expect(queue.items.map((item) => item.id)).toEqual([
      102, 104, 101, 103, 105,
    ]);
    const [two, four, one, three, unknown] = queue.items;
    expect(two).toMatchObject({
      title: "Example Movie Two",
      subtitle: "2025",
      state: "downloading",
      progressPercent: 75,
      etaAt: "2030-01-01T12:00:00.000Z",
      downloadClient: "qBittorrent",
    });
    // No estimatedCompletionTime (live: always missing for queued torrents).
    expect(one).toMatchObject({ state: "queued", etaAt: null });
    expect(four).toMatchObject({
      state: "importing",
      attention: "warning",
      message: "Not an upgrade for existing movie file",
    });
    // size 0: no progress figure, never NaN.
    expect(three).toMatchObject({
      progressPercent: null,
      attention: "warning",
      message: "Нет подключений",
    });
    expect(unknown).toMatchObject({
      title: "Unknown.Release.2021.1080p-GRP",
      subtitle: null,
      state: "paused",
    });
    expect(queue.hiddenRecordCount).toBe(0);
    const text = JSON.stringify(queue);
    expect(text).not.toContain("AAAA0000");
    expect(text).not.toContain("secret-folder");
    expect(text).not.toContain("ExampleIndexer");
  });

  it("groups a Sonarr season pack into one row and never sums its size", () => {
    const queue = mapQueue("sonarr", SONARR_QUEUE, 10);
    expect(queue.items).toHaveLength(2);
    expect(queue.items[0]).toMatchObject({
      title: "Example Show",
      code: "S02",
      subtitle: null,
      recordCount: 3,
      sizeBytes: 12 * 1024 ** 3,
      progressPercent: 75,
    });
    expect(queue.items[1]).toMatchObject({
      title: "Another Show",
      code: "S01E05",
      subtitle: "The Fifth",
      recordCount: 1,
      downloadClient: "SABnzbd",
    });
  });

  it("groups Lidarr albums of one download and keeps the error", () => {
    const queue = mapQueue("lidarr", LIDARR_QUEUE, 10);
    expect(queue.items).toEqual([
      expect.objectContaining({
        title: "Example Artist",
        recordCount: 2,
        state: "failed",
        attention: "error",
        message: "Import failed",
      }),
    ]);
  });

  it("counts what the limit and the page leave out, in records", () => {
    const queue = mapQueue("sonarr", { ...SONARR_QUEUE, totalRecords: 30 }, 1);
    expect(queue.items).toHaveLength(1);
    expect(queue.hiddenRecordCount).toBe(27);
  });

  it("clamps progress when sizeleft exceeds size", () => {
    const queue = mapQueue(
      "radarr",
      { totalRecords: 1, records: [{ id: 1, size: 10, sizeleft: 50 }] },
      5,
    );
    expect(queue.items[0].progressPercent).toBe(0);
  });
});

describe("calendarWindow", () => {
  it("starts at UTC midnight and covers daysAhead more days", () => {
    const { start, end } = calendarWindow(new Date("2026-12-11T23:59:59Z"), 7);
    expect(start.toISOString()).toBe("2026-12-11T00:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-19T00:00:00.000Z");
  });
});

describe("mapUpcoming", () => {
  const window = calendarWindow(NOW, 7);

  it("lists each in-window Radarr release date that is asked for", () => {
    const items = mapUpcoming("radarr", CALENDAR.radarr, {
      ...window,
      limit: 10,
      showUnmonitored: false,
      releaseTypes: ["inCinemas", "digitalRelease", "physicalRelease"],
    });
    expect(items.map((item) => [item.title, item.dateKind])).toEqual([
      ["Example Upcoming Movie", "inCinemas"],
      ["Example Upcoming Movie", "physicalRelease"],
    ]);
    expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
  });

  it("honours releaseTypes and showUnmonitored", () => {
    const items = mapUpcoming("radarr", CALENDAR.radarr, {
      ...window,
      limit: 10,
      showUnmonitored: true,
      releaseTypes: ["digitalRelease"],
    });
    expect(items.map((item) => item.title)).toEqual(["Unmonitored Movie"]);
  });

  it("formats Sonarr episodes and Lidarr albums", () => {
    expect(
      mapUpcoming("sonarr", CALENDAR.sonarr, {
        ...window,
        limit: 5,
        showUnmonitored: false,
      }),
    ).toEqual([
      {
        key: "9001",
        title: "Example Show",
        code: "S02E05",
        subtitle: "Example Episode",
        date: "2026-12-12T02:00:00.000Z",
        dateKind: "airDate",
        hasFile: true,
      },
    ]);
    expect(
      mapUpcoming("lidarr", CALENDAR.lidarr, {
        ...window,
        limit: 5,
        showUnmonitored: false,
      }),
    ).toEqual([
      expect.objectContaining({
        title: "Example Album",
        subtitle: "Example Artist",
        dateKind: "releaseDate",
        hasFile: false,
      }),
    ]);
  });

  it("applies the limit after sorting by date", () => {
    const items = mapUpcoming("radarr", CALENDAR.radarr, {
      ...window,
      limit: 1,
      showUnmonitored: false,
      releaseTypes: ["inCinemas", "physicalRelease"],
    });
    expect(items).toHaveLength(1);
    expect(items[0].dateKind).toBe("inCinemas");
  });
});

describe("mapDisk", () => {
  it("collapses mounts of one volume and drops zero-size ones", () => {
    expect(mapDisk(DISKSPACE)).toEqual([
      // Fullest first: 10 % free before 63 % free.
      {
        path: "/scratch",
        label: "scratch",
        freeBytes: 10_000_000_000,
        totalBytes: 100_000_000_000,
      },
      {
        path: "/",
        label: null,
        freeBytes: 4_290_000_000_000,
        totalBytes: 6_780_000_000_000,
      },
    ]);
  });
});

describe("reduceLibrary", () => {
  it("totals each app's library", () => {
    const GiB = 1024 ** 3;
    expect(reduceLibrary(LIBRARY.radarr)).toEqual({
      total: 3,
      monitored: 2,
      sizeOnDiskBytes: 8 * GiB,
    });
    expect(reduceLibrary(LIBRARY.sonarr)).toEqual({
      total: 2,
      monitored: 2,
      sizeOnDiskBytes: 30 * GiB,
    });
    expect(reduceLibrary(LIBRARY.lidarr)).toEqual({
      total: 2,
      monitored: 1,
      sizeOnDiskBytes: 2 * GiB,
    });
  });
});
