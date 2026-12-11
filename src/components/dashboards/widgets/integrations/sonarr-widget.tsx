"use client";

import { ServarrWidget } from "@/components/dashboards/widgets/integrations/servarr/servarr-widget";
import type { SonarrPayload } from "@/lib/dashboards/integrations/sonarr/types";

// The Sonarr tile: the shared Servarr tile (./servarr/servarr-widget.tsx).
// `data` is null while the widget has no connection yet.
export function SonarrWidget({ data }: { data: SonarrPayload | null }) {
  return <ServarrWidget app="sonarr" data={data} />;
}
