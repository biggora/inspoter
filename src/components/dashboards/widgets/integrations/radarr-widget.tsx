"use client";

import { ServarrWidget } from "@/components/dashboards/widgets/integrations/servarr/servarr-widget";
import type { RadarrPayload } from "@/lib/dashboards/integrations/radarr/types";

// The Radarr tile: the shared Servarr tile (./servarr/servarr-widget.tsx).
// `data` is null while the widget has no connection yet.
export function RadarrWidget({ data }: { data: RadarrPayload | null }) {
  return <ServarrWidget app="radarr" data={data} />;
}
