import { z } from "zod";
import { VALIDATION_MESSAGES } from "@/lib/validation/error-map";

// The part of a widget config every self-hosted app widget shares: an optional
// heading and the connection it reads. A secret never appears in a widget
// config — only the id of the AppConnection that holds it.
//
// Lives apart from src/lib/validation/dashboards.ts, which imports each app's
// schema: a per-app schema importing back from there would be a cycle.
//
// A null `connectionId` is "not configured yet": the tile asks for a connection
// instead of fetching, so the widget can be added from the picker in one click
// like every other kind. Whether the id names a real connection of the right
// app is decided at resolve time, not here.

const WIDGET_TITLE_MAX = 60;

export const integrationTitleField = z
  .string()
  .trim()
  .max(WIDGET_TITLE_MAX, {
    error: () => VALIDATION_MESSAGES.dashboard.titleTooLong,
  })
  .optional();

export const connectionIdField = z
  .string()
  .min(1)
  .max(64)
  .nullable()
  .default(null);

/**
 * `integrationConfigSchema({ limit: z.number()... })` — the shared fields plus
 * the app's own. Unknown keys are stripped, like every other widget schema.
 */
export function integrationConfigSchema<Shape extends z.ZodRawShape>(
  shape: Shape,
) {
  return z.object({
    title: integrationTitleField,
    connectionId: connectionIdField,
    ...shape,
  });
}

/** The schema of an app with no options beyond the connection. */
export const baseIntegrationConfigSchema = integrationConfigSchema({});
