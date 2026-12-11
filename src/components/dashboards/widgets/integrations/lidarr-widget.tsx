"use client";

import { ServarrWidget } from "@/components/dashboards/widgets/integrations/servarr/servarr-widget";
import type { LidarrPayload } from "@/lib/dashboards/integrations/lidarr/types";

// The Lidarr tile: the shared Servarr tile (./servarr/servarr-widget.tsx).
// `data` is null while the widget has no connection yet.
export function LidarrWidget({ data }: { data: LidarrPayload | null }) {
  return <ServarrWidget app="lidarr" data={data} />;
}
