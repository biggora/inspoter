"use client";

import type { AppIntegration } from "@/generated/prisma/client";
import type {
  WidgetError,
  WidgetPayload,
} from "@/lib/dashboards/widget-payloads";
import { AdguardWidget } from "./adguard-widget";
import { RadarrWidget } from "./radarr-widget";
import { SonarrWidget } from "./sonarr-widget";
import { LidarrWidget } from "./lidarr-widget";
import { ProwlarrWidget } from "./prowlarr-widget";
import { QbittorrentWidget } from "./qbittorrent-widget";
import { SeerrWidget } from "./seerr-widget";
import { MyspeedWidget } from "./myspeed-widget";

// Dispatches a self-hosted app widget's payload to its tile. Written once: an
// app's session replaces the body of its own ./<app>-widget.tsx and never edits
// this file. A payload of another kind (only possible mid-refresh, right after a
// widget changed kind) renders nothing, like every other kind.
export function IntegrationWidgetBody({
  kind,
  payload,
}: {
  kind: AppIntegration;
  // WidgetBody has already turned a WidgetError into the error card.
  payload: Exclude<WidgetPayload, WidgetError> | undefined;
}) {
  switch (kind) {
    case "ADGUARD":
      return payload?.kind === "ADGUARD" ? (
        <AdguardWidget data={payload.data} />
      ) : null;
    case "RADARR":
      return payload?.kind === "RADARR" ? (
        <RadarrWidget data={payload.data} />
      ) : null;
    case "SONARR":
      return payload?.kind === "SONARR" ? (
        <SonarrWidget data={payload.data} />
      ) : null;
    case "LIDARR":
      return payload?.kind === "LIDARR" ? (
        <LidarrWidget data={payload.data} />
      ) : null;
    case "PROWLARR":
      return payload?.kind === "PROWLARR" ? (
        <ProwlarrWidget data={payload.data} />
      ) : null;
    case "QBITTORRENT":
      return payload?.kind === "QBITTORRENT" ? (
        <QbittorrentWidget data={payload.data} />
      ) : null;
    case "SEERR":
      return payload?.kind === "SEERR" ? (
        <SeerrWidget data={payload.data} />
      ) : null;
    case "MYSPEED":
      return payload?.kind === "MYSPEED" ? (
        <MyspeedWidget data={payload.data} />
      ) : null;
  }
}
