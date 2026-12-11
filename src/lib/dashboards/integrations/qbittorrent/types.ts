// The qBittorrent widget's payload: what resolve() returns and the tile draws.
// Dependency-free (no server imports) because the client tile and
// src/lib/dashboards/widget-payloads.ts both import it.
//
// PLACEHOLDER — replace this interface with the real shape (ISO strings for
// timestamps, decimal strings for byte counts that can exceed 2^53), and delete
// `implemented`.
export interface QbittorrentPayload {
  implemented: false;
}
