// Synthetic `GET /api/speedtests` rows in MySpeed 1.0.9's shape (newest first),
// modelled on the real home lab: tests every 3 hours, ~4 days of good Ookla
// results after a month of failing Cloudflare tests (-1 / -1 / -1 plus an
// `error` message).

export const NOW = new Date("2026-12-11T12:00:00.000Z");
const HOUR = 3_600_000;

export interface Row {
  id: number;
  serverId?: number;
  ping: number | null;
  download: number | null;
  upload: number | null;
  error?: string;
  type: "auto" | "custom";
  time: number | null;
  created: string;
}

let nextId = 1;

export function goodRow(
  hoursAgo: number,
  download: number,
  upload: number,
  ping: number | null,
): Row {
  return {
    id: nextId++,
    serverId: 7322,
    ping,
    download,
    upload,
    type: "auto",
    time: 21,
    created: new Date(NOW.getTime() - hoursAgo * HOUR).toISOString(),
  };
}

export function failedRow(hoursAgo: number): Row {
  return {
    id: nextId++,
    ping: -1,
    download: -1,
    upload: -1,
    error: "Validation error",
    type: "auto",
    time: null,
    created: new Date(NOW.getTime() - hoursAgo * HOUR).toISOString(),
  };
}

/**
 * 32 good tests 1 h, 4 h, … 94 h ago (download 400/500, upload 40/50, ping
 * 10/20 alternating, so every mean is 450 / 45 / 15), then a failed test every
 * 3 h from 97 h back to the 30-day edge. Newest first, as the API lists them.
 */
export function homeLabRows(): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < 32; i += 1) {
    const even = i % 2 === 0;
    rows.push(
      goodRow(1 + i * 3, even ? 400 : 500, even ? 40 : 50, even ? 10 : 20),
    );
  }
  for (let hoursAgo = 97; hoursAgo < 720; hoursAgo += 3) {
    rows.push(failedRow(hoursAgo));
  }
  return rows;
}
