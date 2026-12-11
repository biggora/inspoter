import type { z } from "zod";
import { integrationConfigSchema } from "@/lib/dashboards/integrations/core/config";

// Config of a Radarr widget: the shared `title` and `connectionId` plus
// whatever options the tile offers. Add fields with defaults so every stored
// config keeps parsing; never put a secret here.
export const radarrConfigSchema = integrationConfigSchema({});

export type RadarrConfig = z.infer<typeof radarrConfigSchema>;
