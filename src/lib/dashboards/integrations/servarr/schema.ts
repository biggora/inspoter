import { z } from "zod";
import { integrationConfigSchema } from "@/lib/dashboards/integrations/core/config";
import {
  RADARR_RELEASE_TYPES,
  SERVARR_SECTIONS,
  SERVARR_STATS,
} from "@/lib/dashboards/integrations/servarr/types";

// Config shared by the Radarr, Sonarr and Lidarr widgets. Every option has a
// default, so a widget added from the picker in one click parses, and a stored
// config from before an option existed keeps parsing. Imports only zod and
// core/config: validation/dashboards.ts imports the app schemas, so anything
// from there would be a cycle. Repeated list values are dropped by the resolver.

export const SERVARR_LIMIT_MAX = 20;
export const SERVARR_DAYS_AHEAD_MAX = 30;

export const DEFAULT_SERVARR_SECTIONS = ["stats", "health", "queue"] as const;
export const DEFAULT_SERVARR_STATS = ["missing", "queued"] as const;
export const DEFAULT_RADARR_RELEASE_TYPES = [
  "inCinemas",
  "digitalRelease",
] as const;

function servarrShape() {
  return {
    /** Which sections render — and so which upstream calls are made. */
    sections: z
      .array(z.enum(SERVARR_SECTIONS))
      .min(1)
      .default([...DEFAULT_SERVARR_SECTIONS]),
    /** Counters of the `stats` section. Library ones read the whole library. */
    stats: z.array(z.enum(SERVARR_STATS)).default([...DEFAULT_SERVARR_STATS]),
    /** Rows per list (queue, upcoming). */
    limit: z.number().int().min(1).max(SERVARR_LIMIT_MAX).default(5),
    /** Upcoming window, from the start of today (UTC). */
    daysAhead: z.number().int().min(1).max(SERVARR_DAYS_AHEAD_MAX).default(7),
    /** List unmonitored items in `upcoming` too. */
    showUnmonitored: z.boolean().default(false),
  };
}

export const servarrConfigSchema = integrationConfigSchema(servarrShape());
export type ServarrConfig = z.infer<typeof servarrConfigSchema>;

/** Radarr adds which of a movie's release dates count as "upcoming". */
export const radarrServarrConfigSchema = integrationConfigSchema({
  ...servarrShape(),
  releaseTypes: z
    .array(z.enum(RADARR_RELEASE_TYPES))
    .default([...DEFAULT_RADARR_RELEASE_TYPES]),
});
export type RadarrServarrConfig = z.infer<typeof radarrServarrConfigSchema>;
