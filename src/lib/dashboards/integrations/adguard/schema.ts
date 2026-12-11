import type { z } from "zod";
import { integrationConfigSchema } from "@/lib/dashboards/integrations/core/config";

// Config of a AdGuard Home widget: the shared `title` and `connectionId` plus
// whatever options the tile offers. Add fields with defaults so every stored
// config keeps parsing; never put a secret here.
export const adguardConfigSchema = integrationConfigSchema({});

export type AdguardConfig = z.infer<typeof adguardConfigSchema>;
