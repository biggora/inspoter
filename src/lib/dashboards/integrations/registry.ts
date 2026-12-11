import type { AppIntegration } from "@/generated/prisma/client";
import type { ConnectionClient } from "@/lib/dashboards/integrations/core/client";
import type { ProbeResult } from "@/lib/dashboards/integrations/core/probe";
import * as adguardClient from "@/lib/dashboards/integrations/adguard/client";
import * as adguardResolver from "@/lib/dashboards/integrations/adguard/resolver";
import * as lidarrClient from "@/lib/dashboards/integrations/lidarr/client";
import * as lidarrResolver from "@/lib/dashboards/integrations/lidarr/resolver";
import * as myspeedClient from "@/lib/dashboards/integrations/myspeed/client";
import * as myspeedResolver from "@/lib/dashboards/integrations/myspeed/resolver";
import * as prowlarrClient from "@/lib/dashboards/integrations/prowlarr/client";
import * as prowlarrResolver from "@/lib/dashboards/integrations/prowlarr/resolver";
import * as qbittorrentClient from "@/lib/dashboards/integrations/qbittorrent/client";
import * as qbittorrentResolver from "@/lib/dashboards/integrations/qbittorrent/resolver";
import * as radarrClient from "@/lib/dashboards/integrations/radarr/client";
import * as radarrResolver from "@/lib/dashboards/integrations/radarr/resolver";
import * as seerrClient from "@/lib/dashboards/integrations/seerr/client";
import * as seerrResolver from "@/lib/dashboards/integrations/seerr/resolver";
import * as sonarrClient from "@/lib/dashboards/integrations/sonarr/client";
import * as sonarrResolver from "@/lib/dashboards/integrations/sonarr/resolver";

// Server-side registry: the two functions every app provides. This file is
// written once; an app's session edits only its own client.ts / resolver.ts.

export interface IntegrationModule {
  /** The "Test connection" action. Throws IntegrationError on failure. */
  probe(client: ConnectionClient): Promise<ProbeResult>;
  /** Builds the widget payload from the app. `config` was parsed by the app's
   *  own schema. Throws IntegrationError on failure. */
  resolve(client: ConnectionClient, config: never): Promise<unknown>;
}

export const INTEGRATION_MODULES: Record<AppIntegration, IntegrationModule> = {
  ADGUARD: { probe: adguardClient.probe, resolve: adguardResolver.resolve },
  RADARR: { probe: radarrClient.probe, resolve: radarrResolver.resolve },
  SONARR: { probe: sonarrClient.probe, resolve: sonarrResolver.resolve },
  LIDARR: { probe: lidarrClient.probe, resolve: lidarrResolver.resolve },
  PROWLARR: { probe: prowlarrClient.probe, resolve: prowlarrResolver.resolve },
  QBITTORRENT: {
    probe: qbittorrentClient.probe,
    resolve: qbittorrentResolver.resolve,
  },
  SEERR: { probe: seerrClient.probe, resolve: seerrResolver.resolve },
  MYSPEED: { probe: myspeedClient.probe, resolve: myspeedResolver.resolve },
};
