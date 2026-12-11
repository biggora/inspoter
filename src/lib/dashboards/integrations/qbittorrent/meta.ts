import type { AppMeta } from "@/lib/dashboards/integrations/core/meta";

// Client-safe facts about qBittorrent: its connection form, its tile size and
// whether its widget is real yet. Flip `implemented` to true in the change that
// replaces the placeholder tile — that is what makes the kind appear in the
// widget picker.
export const qbittorrentMeta: AppMeta = {
  app: "QBITTORRENT",
  label: "qBittorrent",
  icon: "ri-download-cloud-2-line",
  auth: "usernamePassword",
  authOptional: true,
  exampleUrl: "http://192.168.1.10:8080",
  implemented: false,
  defaultSize: { w: 4, h: 4 },
  minSize: { w: 3, h: 2 },
};
