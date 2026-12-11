import type { AppIntegration } from "@/generated/prisma/client";
import type { AppMeta } from "@/lib/dashboards/integrations/core/meta";
import { adguardMeta } from "@/lib/dashboards/integrations/adguard/meta";
import { lidarrMeta } from "@/lib/dashboards/integrations/lidarr/meta";
import { myspeedMeta } from "@/lib/dashboards/integrations/myspeed/meta";
import { prowlarrMeta } from "@/lib/dashboards/integrations/prowlarr/meta";
import { qbittorrentMeta } from "@/lib/dashboards/integrations/qbittorrent/meta";
import { radarrMeta } from "@/lib/dashboards/integrations/radarr/meta";
import { seerrMeta } from "@/lib/dashboards/integrations/seerr/meta";
import { sonarrMeta } from "@/lib/dashboards/integrations/sonarr/meta";

// Client-safe registry of the supported apps. A new app is one more line here
// and in registry.ts; an existing app never edits this file — it edits its own
// integrations/<app>/meta.ts.

export const APP_META: Record<AppIntegration, AppMeta> = {
  ADGUARD: adguardMeta,
  RADARR: radarrMeta,
  SONARR: sonarrMeta,
  LIDARR: lidarrMeta,
  PROWLARR: prowlarrMeta,
  QBITTORRENT: qbittorrentMeta,
  SEERR: seerrMeta,
  MYSPEED: myspeedMeta,
};

/** Catalogue order of the apps, in the settings form and the widget picker. */
export const INTEGRATION_APPS = [
  "ADGUARD",
  "RADARR",
  "SONARR",
  "LIDARR",
  "PROWLARR",
  "QBITTORRENT",
  "SEERR",
  "MYSPEED",
] as const satisfies readonly AppIntegration[];

export function isIntegrationApp(value: string): value is AppIntegration {
  return Object.hasOwn(APP_META, value);
}
