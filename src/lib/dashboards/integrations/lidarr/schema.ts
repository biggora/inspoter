import {
  servarrConfigSchema,
  type ServarrConfig,
} from "@/lib/dashboards/integrations/servarr/schema";

// Config of a Lidarr widget: the shared `title` and `connectionId` plus the
// Servarr options (sections, counters, list size, upcoming window). Every
// option has a default; never put a secret here.
export const lidarrConfigSchema = servarrConfigSchema;

export type LidarrConfig = ServarrConfig;
