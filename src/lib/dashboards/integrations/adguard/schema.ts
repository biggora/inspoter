import { z } from "zod";
import { integrationConfigSchema } from "@/lib/dashboards/integrations/core/config";
import { ADGUARD_RANGES } from "@/lib/dashboards/integrations/adguard/types";

// Config of an AdGuard Home widget: the shared `title` and `connectionId` plus
// the tile's own options. Every option has a default, so `{}` and every stored
// config keep parsing; never put a secret here.
export const adguardConfigSchema = integrationConfigSchema({
  range: z.enum(ADGUARD_RANGES).default("instance"),
  showGraph: z.boolean().default(true),
  showTopBlocked: z.boolean().default(true),
  showTopClients: z.boolean().default(false),
  showTopQueried: z.boolean().default(false),
  limit: z.number().int().min(1).max(20).default(5),
});

export type AdguardConfig = z.infer<typeof adguardConfigSchema>;
