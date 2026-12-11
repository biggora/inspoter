import { z } from "zod";
import { integrationConfigSchema } from "@/lib/dashboards/integrations/core/config";
import {
  SEERR_COUNT_FIELDS,
  SEERR_REQUEST_FILTERS,
  SEERR_REQUEST_SORTS,
} from "@/lib/dashboards/integrations/seerr/types";
import { VALIDATION_MESSAGES } from "@/lib/validation/error-map";

// Config of a Seerr widget: the shared `title` and `connectionId` plus the
// tile's options. Every field has a default so `{}` parses; never a secret.

/**
 * At most 10 requests: each title the tile has not seen yet costs one call to
 * Seerr (its `/request` answer carries no title or poster).
 */
export const SEERR_REQUEST_LIMIT_MAX = 10;

const limitError = {
  error: () => VALIDATION_MESSAGES.dashboard.limitOutOfRange,
};

export const seerrConfigSchema = integrationConfigSchema({
  counts: z
    .array(z.enum(SEERR_COUNT_FIELDS))
    .max(SEERR_COUNT_FIELDS.length)
    .transform((fields) => [...new Set(fields)])
    .default(["pending", "approved", "processing", "completed"]),
  showIssues: z.boolean().default(false),
  showRequests: z.boolean().default(true),
  statusFilter: z.enum(SEERR_REQUEST_FILTERS).default("all"),
  sort: z.enum(SEERR_REQUEST_SORTS).default("added"),
  limit: z
    .number()
    .int()
    .min(1, limitError)
    .max(SEERR_REQUEST_LIMIT_MAX, limitError)
    .default(5),
  showPosters: z.boolean().default(true),
  showRequester: z.boolean().default(true),
});

export type SeerrConfig = z.infer<typeof seerrConfigSchema>;
