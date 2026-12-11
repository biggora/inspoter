import type { AppMeta } from "@/lib/dashboards/integrations/core/meta";

// Client-safe facts about qBittorrent: its connection form, its tile size and
// whether its widget is real yet.
//
// Credentials are optional: behind a trusted proxy (or a whitelisted subnet)
// qBittorrent skips its own login. `usesAuthorizationHeader` stays unset: the
// login travels as a session cookie, so a proxy credential next to a username
// and password is legitimate. An API key (qBittorrent >= 5.2) never replaces a
// proxy's `Authorization` header — see client.ts.
export const qbittorrentMeta: AppMeta = {
  app: "QBITTORRENT",
  label: "qBittorrent",
  icon: "ri-download-cloud-2-line",
  auth: "usernamePassword",
  authOptional: true,
  exampleUrl: "http://192.168.1.10:8080",
  implemented: true,
  defaultSize: { w: 4, h: 4 },
  minSize: { w: 3, h: 2 },
};
