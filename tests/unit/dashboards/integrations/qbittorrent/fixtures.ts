// Scrubbed `GET /api/v2/sync/maindata?rid=0` answers. The shape follows the
// real instance (qBittorrent 5.1.4, read 2026-12-11): the same top-level keys,
// `server_state` types and torrent fields; names, hashes, paths and addresses
// are made up. Fields InSpotter must never forward (save_path, magnet_uri,
// tracker, last_external_address_v4) are present on purpose.

const NOW_S = 1_765_400_000; // 2025-12-10T20:53:20Z

function torrent(overrides: Record<string, unknown>) {
  return {
    added_on: NOW_S - 3_600,
    amount_left: 0,
    category: "linux",
    completion_on: 0,
    content_path: "/downloads/secret-path/file.iso",
    dlspeed: 0,
    downloaded: 0,
    eta: 8_640_000,
    magnet_uri: "magnet:?xt=urn:btih:secret-magnet",
    num_leechs: 0,
    num_seeds: 0,
    priority: 1,
    progress: 0,
    ratio: 0,
    save_path: "/downloads/secret-path",
    size: 1_073_741_824,
    state: "queuedDL",
    total_size: 1_073_741_824,
    tracker: "https://tracker.secret.example/announce",
    uploaded: 0,
    upspeed: 0,
    ...overrides,
  };
}

/** qBittorrent 5.x: every state group once, with the sentinels. */
export const MAINDATA_5X = {
  rid: 1,
  full_update: true,
  categories: { linux: { name: "linux", savePath: "" } },
  trackers: { "https://tracker.secret.example/announce": ["h1"] },
  server_state: {
    alltime_dl: 5_497_558_138_880,
    alltime_ul: 2_199_023_255_552,
    connection_status: "connected",
    dht_nodes: 312,
    dl_info_data: 3_221_225_472,
    dl_info_speed: 13_002_342,
    dl_rate_limit: 0,
    free_space_on_disk: 1_319_413_953_331,
    global_ratio: "1.37",
    last_external_address_v4: "203.0.113.77",
    last_external_address_v6: "",
    queueing: true,
    refresh_interval: 1500,
    up_info_data: 1_288_490_188,
    up_info_speed: 1_258_291,
    up_rate_limit: 5_242_880,
    use_alt_speed_limits: true,
  },
  torrents: {
    h01: torrent({
      name: "Alpha Linux 24.04 ISO",
      state: "downloading",
      progress: 0.42,
      dlspeed: 9_000_000,
      upspeed: 1_000,
      eta: 7_500,
      added_on: NOW_S - 100,
    }),
    h02: torrent({
      name: "Bravo Dataset",
      state: "forcedMetaDL",
      progress: 0,
      dlspeed: 4_000_000,
      eta: 60,
    }),
    h03: torrent({
      name: "Charlie Archive",
      state: "stalledDL",
      progress: 0.1,
    }),
    h04: torrent({ name: "Delta Mirror", state: "queuedDL", progress: 0 }),
    h05: torrent({
      name: "Echo Backup",
      state: "uploading",
      progress: 1,
      upspeed: 250_000,
      ratio: 2.5,
    }),
    h06: torrent({
      name: "Foxtrot Docs",
      state: "stalledUP",
      progress: 1,
      ratio: -1,
    }),
    h07: torrent({
      name: "Golf Sample",
      state: "stoppedUP",
      progress: 1,
      ratio: 10_000,
    }),
    h08: torrent({
      name: "Hotel Fonts",
      state: "stoppedDL",
      progress: 0.5,
      size: 0,
      total_size: 2_048,
    }),
    h09: torrent({
      name: "India Photos",
      state: "missingFiles",
      progress: 0.3,
    }),
    h10: torrent({ name: "Juliet Music", state: "moving", progress: 1 }),
    h11: torrent({ name: "Kilo Video", state: "checkingResumeData" }),
    h12: torrent({ name: "Lima Unknown", state: "somethingNew" }),
  },
};

/** qBittorrent 4.x: "paused" spellings, no global ratio, no free space yet. */
export const MAINDATA_4X = {
  rid: 1,
  full_update: true,
  server_state: {
    connection_status: "firewalled",
    dl_info_speed: 0,
    up_info_speed: 0,
    dl_rate_limit: 0,
    up_rate_limit: 0,
    free_space_on_disk: 0,
    global_ratio: "-",
    use_alt_speed_limits: false,
  },
  torrents: {
    a1: torrent({ name: "Mike Paused Download", state: "pausedDL" }),
    a2: torrent({
      name: "November Paused Seed",
      state: "pausedUP",
      progress: 1,
    }),
    a3: torrent({ name: "Oscar Checking", state: "queuedForChecking" }),
  },
};

export const MAINDATA_EMPTY = {
  rid: 1,
  full_update: true,
  server_state: { connection_status: "connected", global_ratio: "0.00" },
};
