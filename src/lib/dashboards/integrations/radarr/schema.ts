import {
  radarrServarrConfigSchema,
  type RadarrServarrConfig,
} from "@/lib/dashboards/integrations/servarr/schema";

// Config of a Radarr widget: the shared `title` and `connectionId` plus the
// Servarr options (sections, counters, list size, upcoming window). Every
// option has a default; never put a secret here.
export const radarrConfigSchema = radarrServarrConfigSchema;

export type RadarrConfig = RadarrServarrConfig;
