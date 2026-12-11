import type {
  AppIntegration,
  DashboardWidgetKind,
} from "@/generated/prisma/client";
import { APP_META, INTEGRATION_APPS } from "@/lib/dashboards/integrations/meta";

// The size envelope of every widget kind, in grid cells. Shared by the server
// (placement of a newly added widget, layout validation) and the client (resize
// clamping), so a widget can never be persisted at a size the UI refuses to
// render.
//
// `needsServerData` marks the kinds resolveWidgetData() has to fetch for.
// CLOCK and NOTE are self-contained: the clock ticks in the browser and the
// note's text lives in its own config.

export interface WidgetSize {
  w: number;
  h: number;
}

export interface WidgetKindSpec {
  defaultSize: WidgetSize;
  minSize: WidgetSize;
  maxSize: WidgetSize;
  needsServerData: boolean;
}

export const GRID_COLUMNS = 12;
export const GRID_MAX_WIDGET_ROWS = 20;

// The self-hosted app widgets read their size from the app's own meta.ts, so an
// app tweaks its tile without touching this file.
function integrationSpec(app: AppIntegration): WidgetKindSpec {
  const { defaultSize, minSize } = APP_META[app];
  return {
    defaultSize,
    minSize,
    maxSize: { w: GRID_COLUMNS, h: GRID_MAX_WIDGET_ROWS },
    needsServerData: true,
  };
}

export const WIDGET_KIND_SPECS: Record<DashboardWidgetKind, WidgetKindSpec> = {
  CLOCK: {
    defaultSize: { w: 3, h: 2 },
    minSize: { w: 2, h: 1 },
    maxSize: { w: 12, h: GRID_MAX_WIDGET_ROWS },
    needsServerData: false,
  },
  WEATHER: {
    defaultSize: { w: 3, h: 2 },
    minSize: { w: 2, h: 2 },
    maxSize: { w: 6, h: GRID_MAX_WIDGET_ROWS },
    needsServerData: true,
  },
  CALENDAR: {
    defaultSize: { w: 4, h: 4 },
    minSize: { w: 3, h: 3 },
    maxSize: { w: 8, h: GRID_MAX_WIDGET_ROWS },
    needsServerData: true,
  },
  NOTE: {
    defaultSize: { w: 3, h: 3 },
    minSize: { w: 2, h: 2 },
    maxSize: { w: 12, h: GRID_MAX_WIDGET_ROWS },
    needsServerData: false,
  },
  BOOKMARKS: {
    defaultSize: { w: 4, h: 3 },
    minSize: { w: 2, h: 2 },
    maxSize: { w: 12, h: GRID_MAX_WIDGET_ROWS },
    needsServerData: true,
  },
  SERVICE_STATUS: {
    defaultSize: { w: 4, h: 3 },
    minSize: { w: 2, h: 2 },
    maxSize: { w: 12, h: GRID_MAX_WIDGET_ROWS },
    needsServerData: true,
  },
  SERVER_METRICS: {
    defaultSize: { w: 4, h: 3 },
    minSize: { w: 3, h: 2 },
    maxSize: { w: 12, h: GRID_MAX_WIDGET_ROWS },
    needsServerData: true,
  },
  MAIL: {
    defaultSize: { w: 4, h: 4 },
    minSize: { w: 3, h: 2 },
    maxSize: { w: 12, h: GRID_MAX_WIDGET_ROWS },
    needsServerData: true,
  },
  MESSAGES: {
    defaultSize: { w: 4, h: 4 },
    minSize: { w: 3, h: 2 },
    maxSize: { w: 12, h: GRID_MAX_WIDGET_ROWS },
    needsServerData: true,
  },
  ALERTS: {
    defaultSize: { w: 4, h: 4 },
    minSize: { w: 3, h: 2 },
    maxSize: { w: 12, h: GRID_MAX_WIDGET_ROWS },
    needsServerData: true,
  },
  LOGS: {
    defaultSize: { w: 6, h: 4 },
    minSize: { w: 3, h: 2 },
    maxSize: { w: 12, h: GRID_MAX_WIDGET_ROWS },
    needsServerData: true,
  },
  KANBAN: {
    defaultSize: { w: 4, h: 4 },
    minSize: { w: 3, h: 2 },
    maxSize: { w: 12, h: GRID_MAX_WIDGET_ROWS },
    needsServerData: true,
  },
  RSS: {
    defaultSize: { w: 4, h: 4 },
    minSize: { w: 3, h: 2 },
    maxSize: { w: 12, h: GRID_MAX_WIDGET_ROWS },
    needsServerData: true,
  },
  YOUTUBE: {
    defaultSize: { w: 4, h: 4 },
    minSize: { w: 3, h: 2 },
    maxSize: { w: 12, h: GRID_MAX_WIDGET_ROWS },
    needsServerData: true,
  },
  ADGUARD: integrationSpec("ADGUARD"),
  RADARR: integrationSpec("RADARR"),
  SONARR: integrationSpec("SONARR"),
  LIDARR: integrationSpec("LIDARR"),
  PROWLARR: integrationSpec("PROWLARR"),
  QBITTORRENT: integrationSpec("QBITTORRENT"),
  SEERR: integrationSpec("SEERR"),
  MYSPEED: integrationSpec("MYSPEED"),
};

// Catalogue order — the order the widget picker lists kinds in: the three
// global widgets first, then the ones that read a dashboard section.
export const WIDGET_KIND_ORDER: DashboardWidgetKind[] = [
  "CLOCK",
  "WEATHER",
  "CALENDAR",
  "NOTE",
  "BOOKMARKS",
  "KANBAN",
  "SERVICE_STATUS",
  "SERVER_METRICS",
  "MAIL",
  "MESSAGES",
  "ALERTS",
  "LOGS",
  "RSS",
  "YOUTUBE",
  ...INTEGRATION_APPS,
];

export function specFor(kind: DashboardWidgetKind): WidgetKindSpec {
  return WIDGET_KIND_SPECS[kind];
}
