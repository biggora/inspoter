import { z } from "zod";
import { integrationConfigSchema } from "@/lib/dashboards/integrations/core/config";
import {
  PROWLARR_INDEXER_LISTS,
  PROWLARR_STATS_WINDOWS,
} from "@/lib/dashboards/integrations/prowlarr/types";

// Config of a Prowlarr widget: the shared `title` and `connectionId` plus the
// tile's display options. Every option has a default, so `{}` parses.
export const prowlarrConfigSchema = integrationConfigSchema({
  /** `attention` lists only failing and disabled indexers. */
  indexerList: z.enum(PROWLARR_INDEXER_LISTS).default("all"),
  limit: z.number().int().min(1).max(20).default(5),
  showStats: z.boolean().default(true),
  statsWindow: z.enum(PROWLARR_STATS_WINDOWS).default("7d"),
  showHealth: z.boolean().default(true),
});

export type ProwlarrConfig = z.infer<typeof prowlarrConfigSchema>;
