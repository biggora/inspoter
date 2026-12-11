import type { AppMeta } from "@/lib/dashboards/integrations/core/meta";

// Client-safe facts about MySpeed: its connection form, its tile size and
// whether its widget is real yet. Flip `implemented` to true in the change that
// replaces the placeholder tile — that is what makes the kind appear in the
// widget picker.
export const myspeedMeta: AppMeta = {
  app: "MYSPEED",
  label: "MySpeed",
  icon: "ri-speed-up-line",
  auth: "password",
  authOptional: true,
  exampleUrl: "http://192.168.1.10:5216",
  implemented: false,
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 3, h: 2 },
};
