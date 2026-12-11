import type { AppMeta } from "@/lib/dashboards/integrations/core/meta";

// Client-safe facts about MySpeed: its connection form, its tile size and
// whether its widget is real yet. The app password is optional — MySpeed often
// runs with none, gated (if at all) by a proxy in front of it, whose credential
// the connection carries separately. MySpeed reads its own password from the
// `password` / `x-password` headers, never `Authorization`, so the two coexist.
export const myspeedMeta: AppMeta = {
  app: "MYSPEED",
  label: "MySpeed",
  icon: "ri-speed-up-line",
  auth: "password",
  authOptional: true,
  exampleUrl: "http://192.168.1.10:5216",
  implemented: true,
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 3, h: 2 },
};
