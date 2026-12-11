import { z } from "zod";
import { integrationConfigSchema } from "@/lib/dashboards/integrations/core/config";
import { MYSPEED_RANGES } from "@/lib/dashboards/integrations/myspeed/types";

// Config of a MySpeed widget: the shared `title` and `connectionId` plus the
// history chart's range and whether to draw it. Every option has a default so
// every stored config keeps parsing; never put a secret here.
export const myspeedConfigSchema = integrationConfigSchema({
  range: z.enum(MYSPEED_RANGES).default("7d"),
  showChart: z.boolean().default(true),
});

export type MyspeedConfig = z.infer<typeof myspeedConfigSchema>;
