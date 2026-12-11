import { describe, expect, it } from "vitest";

import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import {
  buildPayload,
  classifyState,
  parseMaindata,
} from "@/lib/dashboards/integrations/qbittorrent/map";
import { qbittorrentConfigSchema } from "@/lib/dashboards/integrations/qbittorrent/schema";
import { MAINDATA_4X, MAINDATA_5X, MAINDATA_EMPTY } from "./fixtures";

const APP_URL = "https://qbt.example.com";
const config = (options: Record<string, unknown> = {}) =>
  qbittorrentConfigSchema.parse(options);
const names = (payload: ReturnType<typeof buildPayload>) =>
  payload.torrents?.map((torrent) => torrent.name);

describe("qBittorrent config", () => {
  it("parses an empty config to the defaults", () => {
    expect(qbittorrentConfigSchema.parse({})).toEqual({
      connectionId: null,
      showTorrents: true,
      filter: "downloading",
      sort: "speed",
      descending: true,
      hideCompleted: false,
      showFooter: true,
      limit: 5,
    });
  });

  it("rejects unknown options and out-of-range limits", () => {
    expect(
      qbittorrentConfigSchema.safeParse({ filter: "paused2" }).success,
    ).toBe(false);
    expect(qbittorrentConfigSchema.safeParse({ sort: "seeds" }).success).toBe(
      false,
    );
    expect(qbittorrentConfigSchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(qbittorrentConfigSchema.safeParse({ limit: 21 }).success).toBe(
      false,
    );
  });
});

describe("classifyState", () => {
  it.each([
    ["downloading", "downloading"],
    ["forcedDL", "downloading"],
    ["metaDL", "downloading"],
    ["forcedMetaDL", "downloading"],
    ["allocating", "downloading"],
    ["stalledDL", "stalledDownload"],
    ["queuedDL", "queuedDownload"],
    ["checkingDL", "checkingDownload"],
    ["uploading", "seeding"],
    ["forcedUP", "seeding"],
    ["stalledUP", "stalledUpload"],
    ["queuedUP", "queuedUpload"],
    ["checkingUP", "checkingUpload"],
    ["checkingResumeData", "checking"],
    ["queuedForChecking", "checking"],
    ["pausedDL", "paused"],
    ["pausedUP", "paused"],
    ["stoppedDL", "paused"],
    ["stoppedUP", "paused"],
    ["error", "error"],
    ["missingFiles", "error"],
    ["moving", "moving"],
    ["unknown", "unknown"],
    ["brandNewState", "unknown"],
    ["toString", "unknown"],
    [42, "unknown"],
    [undefined, "unknown"],
  ])("%s -> %s", (state, group) => {
    expect(classifyState(state)).toBe(group);
  });
});

describe("parseMaindata", () => {
  it("maps server_state, with limits, ratio string and free space", () => {
    const snapshot = parseMaindata(MAINDATA_5X);
    const { torrents, ...server } = snapshot;
    expect(server).toEqual({
      connectionStatus: "connected",
      downSpeed: 13_002_342,
      upSpeed: 1_258_291,
      downLimit: null,
      upLimit: 5_242_880,
      altSpeedActive: true,
      sessionDownloaded: 3_221_225_472,
      sessionUploaded: 1_288_490_188,
      allTimeDownloaded: 5_497_558_138_880,
      allTimeUploaded: 2_199_023_255_552,
      globalRatio: 1.37,
      freeSpace: 1_319_413_953_331,
    });
    expect(torrents).toHaveLength(12);
  });

  it("maps torrents and their sentinels", () => {
    const byName = Object.fromEntries(
      parseMaindata(MAINDATA_5X).torrents.map((t) => [t.name, t]),
    );
    expect(byName["Alpha Linux 24.04 ISO"]).toEqual({
      hash: "h01",
      name: "Alpha Linux 24.04 ISO",
      group: "downloading",
      progress: 0.42,
      etaSeconds: 7_500,
      ratio: 0,
      sizeBytes: 1_073_741_824,
      downSpeed: 9_000_000,
      upSpeed: 1_000,
      addedAt: "2025-12-10T20:51:40.000Z",
    });
    // eta 8640000 = no estimate; ratio -1 and >= 9999 = infinite.
    expect(byName["Charlie Archive"].etaSeconds).toBeNull();
    expect(byName["Foxtrot Docs"].ratio).toBeNull();
    expect(byName["Golf Sample"].ratio).toBeNull();
    // `size` 0 (no file selected) falls back to the whole torrent.
    expect(byName["Hotel Fonts"].sizeBytes).toBe(2_048);
  });

  it("reads 4.x answers: '-' ratio, no free space, paused spellings", () => {
    const snapshot = parseMaindata(MAINDATA_4X);
    expect(snapshot.globalRatio).toBeNull();
    expect(snapshot.freeSpace).toBeNull();
    expect(snapshot.downLimit).toBeNull();
    expect(snapshot.upLimit).toBeNull();
    expect(snapshot.connectionStatus).toBe("firewalled");
    expect(snapshot.torrents.map((t) => t.group)).toEqual([
      "paused",
      "paused",
      "checking",
    ]);
  });

  it("treats a snapshot without torrents as an empty library", () => {
    const snapshot = parseMaindata(MAINDATA_EMPTY);
    expect(snapshot.torrents).toEqual([]);
    expect(snapshot.globalRatio).toBe(0);
    expect(snapshot.sessionDownloaded).toBeNull();
  });

  it("truncates long names", () => {
    const snapshot = parseMaindata({
      server_state: {},
      torrents: { x: { name: "n".repeat(500), state: "queuedDL" } },
    });
    expect(snapshot.torrents[0].name).toHaveLength(200);
    expect(snapshot.torrents[0].name.endsWith("…")).toBe(true);
  });

  it.each([
    ["an array", []],
    ["null", null],
    ["no server_state", { torrents: {} }],
    ["a string", "Forbidden"],
  ])("rejects %s as BAD_RESPONSE", (_label, body) => {
    expect(() => parseMaindata(body)).toThrow(IntegrationError);
    try {
      parseMaindata(body);
    } catch (error) {
      expect((error as IntegrationError).code).toBe("BAD_RESPONSE");
    }
  });

  it("never forwards paths, magnets, trackers or the external address", () => {
    const payload = buildPayload(
      parseMaindata(MAINDATA_5X),
      config({ filter: "all", limit: 20 }),
      APP_URL,
    );
    const text = JSON.stringify(payload);
    for (const leak of ["secret", "203.0.113.77", "magnet", "/downloads"]) {
      expect(text).not.toContain(leak);
    }
  });
});

describe("buildPayload", () => {
  const snapshot = parseMaindata(MAINDATA_5X);

  it("counts torrents by group; completed and active overlap", () => {
    expect(buildPayload(snapshot, config(), APP_URL).counts).toEqual({
      total: 12,
      downloading: 4, // downloading, forcedMetaDL, stalledDL, queuedDL
      seeding: 2, // uploading, stalledUP
      paused: 2, // stoppedUP, stoppedDL
      errored: 1, // missingFiles
      completed: 4, // Echo, Foxtrot, Golf, Juliet
      active: 3, // Alpha, Bravo, Echo
    });
  });

  it("shows the downloading torrents by speed by default", () => {
    const payload = buildPayload(snapshot, config(), APP_URL);
    expect(names(payload)).toEqual([
      "Alpha Linux 24.04 ISO",
      "Bravo Dataset",
      "Charlie Archive",
      "Delta Mirror",
    ]);
    expect(payload.matchingCount).toBe(4);
    expect(payload).toMatchObject({
      filter: "downloading",
      showFooter: true,
      appUrl: APP_URL,
    });
  });

  it.each([
    ["seeding", ["Echo Backup", "Foxtrot Docs"]],
    ["paused", ["Golf Sample", "Hotel Fonts"]],
    ["errored", ["India Photos"]],
    ["active", ["Alpha Linux 24.04 ISO", "Bravo Dataset", "Echo Backup"]],
  ])("filters %s", (filter, expected) => {
    const payload = buildPayload(
      snapshot,
      config({ filter, sort: "name", descending: false }),
      APP_URL,
    );
    expect(names(payload)).toEqual(expected);
  });

  it("limits the list but reports how many match", () => {
    const payload = buildPayload(
      snapshot,
      config({ filter: "all", limit: 3 }),
      APP_URL,
    );
    expect(payload.torrents).toHaveLength(3);
    expect(payload.matchingCount).toBe(12);
  });

  it("hides completed torrents from the list, not from the counts", () => {
    const payload = buildPayload(
      snapshot,
      config({ filter: "all", hideCompleted: true, limit: 20 }),
      APP_URL,
    );
    expect(payload.torrents?.every((t) => t.progress < 1)).toBe(true);
    expect(payload.matchingCount).toBe(8);
    expect(payload.counts.total).toBe(12);
  });

  it("sorts by eta ascending with unknown estimates last", () => {
    const payload = buildPayload(
      snapshot,
      config({ sort: "eta", descending: false }),
      APP_URL,
    );
    expect(names(payload)).toEqual([
      "Bravo Dataset", // 60 s
      "Alpha Linux 24.04 ISO", // 7500 s
      "Charlie Archive", // no estimate (name order among nulls)
      "Delta Mirror",
    ]);
  });

  it("keeps unknown values last whatever the direction", () => {
    const payload = buildPayload(
      snapshot,
      config({ filter: "seeding", sort: "ratio", descending: false }),
      APP_URL,
    );
    expect(names(payload)).toEqual(["Echo Backup", "Foxtrot Docs"]);
  });

  it.each([
    ["progress", true, "Echo Backup"],
    ["size", true, "Alpha Linux 24.04 ISO"],
    ["added", true, "Alpha Linux 24.04 ISO"],
    ["name", true, "Lima Unknown"],
    ["name", false, "Alpha Linux 24.04 ISO"],
  ])("sorts by %s (descending %s)", (sort, descending, first) => {
    const payload = buildPayload(
      snapshot,
      config({
        filter: "all",
        sort,
        descending,
      }),
      APP_URL,
    );
    expect(payload.torrents?.[0].name).toBe(first);
  });

  it("leaves the list out when the widget hides it", () => {
    const payload = buildPayload(
      snapshot,
      config({ showTorrents: false, showFooter: false }),
      APP_URL,
    );
    expect(payload.torrents).toBeNull();
    expect(payload.matchingCount).toBe(4);
    expect(payload.showFooter).toBe(false);
  });
});
