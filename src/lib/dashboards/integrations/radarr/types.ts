import type { ServarrPayload } from "@/lib/dashboards/integrations/servarr/types";

// The Radarr widget's payload: the shared Servarr payload (servarr/types.ts),
// with `app: "radarr"`. Dependency-free (type imports only) because the
// client tile and src/lib/dashboards/widget-payloads.ts both import it.
export type RadarrPayload = ServarrPayload;
