import type { AppMeta } from "@/lib/dashboards/integrations/core/meta";

// Client-safe facts about Radarr: its connection form, its tile size and
// whether its widget is real yet. Flip `implemented` to true in the change that
// replaces the placeholder tile — that is what makes the kind appear in the
// widget picker.
export const radarrMeta: AppMeta = {
  app: "RADARR",
  label: "Radarr",
  icon: "ri-movie-2-line",
  auth: "apiKey",
  authOptional: false,
  exampleUrl: "http://192.168.1.10:7878",
  implemented: false,
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 3, h: 2 },
};
