import type { AppMeta } from "@/lib/dashboards/integrations/core/meta";

// Client-safe facts about AdGuard Home: its connection form, its tile size and
// whether its widget is real yet. Flip `implemented` to true in the change that
// replaces the placeholder tile — that is what makes the kind appear in the
// widget picker.
export const adguardMeta: AppMeta = {
  app: "ADGUARD",
  label: "AdGuard Home",
  icon: "ri-shield-check-line",
  auth: "usernamePassword",
  authOptional: true,
  usesAuthorizationHeader: true,
  exampleUrl: "http://192.168.1.2:3000",
  implemented: false,
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 3, h: 2 },
};
