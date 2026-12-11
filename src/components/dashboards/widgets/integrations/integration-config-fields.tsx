"use client";

import type { AppIntegration } from "@/generated/prisma/client";
import { AdguardConfigFields } from "./adguard-config-fields";
import { RadarrConfigFields } from "./radarr-config-fields";
import { SonarrConfigFields } from "./sonarr-config-fields";
import { LidarrConfigFields } from "./lidarr-config-fields";
import { ProwlarrConfigFields } from "./prowlarr-config-fields";
import { QbittorrentConfigFields } from "./qbittorrent-config-fields";
import { SeerrConfigFields } from "./seerr-config-fields";
import { MyspeedConfigFields } from "./myspeed-config-fields";
import type { IntegrationConfigFieldsProps } from "./shared/types";

// Dispatches to the settings form of a self-hosted app widget. Written once; an
// app's session edits only its own ./<app>-config-fields.tsx.
export function IntegrationConfigFields({
  kind,
  ...props
}: IntegrationConfigFieldsProps & { kind: AppIntegration }) {
  switch (kind) {
    case "ADGUARD":
      return <AdguardConfigFields {...props} />;
    case "RADARR":
      return <RadarrConfigFields {...props} />;
    case "SONARR":
      return <SonarrConfigFields {...props} />;
    case "LIDARR":
      return <LidarrConfigFields {...props} />;
    case "PROWLARR":
      return <ProwlarrConfigFields {...props} />;
    case "QBITTORRENT":
      return <QbittorrentConfigFields {...props} />;
    case "SEERR":
      return <SeerrConfigFields {...props} />;
    case "MYSPEED":
      return <MyspeedConfigFields {...props} />;
  }
}
