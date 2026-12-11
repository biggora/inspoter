import type { z } from "zod";
import { integrationConfigSchema } from "@/lib/dashboards/integrations/core/config";

// Config of a Seerr widget: the shared `title` and `connectionId` plus
// whatever options the tile offers. Add fields with defaults so every stored
// config keeps parsing; never put a secret here.
export const seerrConfigSchema = integrationConfigSchema({});

export type SeerrConfig = z.infer<typeof seerrConfigSchema>;
