import type {
  AppIntegration,
  AssistantAccess,
} from "@/generated/prisma/client";

// The per-app ceiling of "Assistant access" (FR-AGT-004), shared by the
// connection form (which offers only the levels up to the ceiling) and the
// service (which enforces it). Type-only imports: the settings dialog imports
// this module too.

// Mirrors the v1 tool catalogue of the plan (section 6): Seerr is the only app
// with a write tool (slice A3 would raise Radarr/Sonarr). An app with no agent
// tools gets NONE, so a grant cannot silently start working in a later release.
export const MAX_ASSISTANT_ACCESS: Record<AppIntegration, AssistantAccess> = {
  SEERR: "WRITE",
  RADARR: "READ",
  SONARR: "READ",
  LIDARR: "READ",
  QBITTORRENT: "READ",
  ADGUARD: "NONE",
  PROWLARR: "NONE",
  MYSPEED: "NONE",
};

const ORDER: readonly AssistantAccess[] = ["NONE", "READ", "WRITE"];

/** The levels an operator may choose for the app, NONE up to its ceiling. */
export function assistantAccessOptions(app: AppIntegration): AssistantAccess[] {
  return ORDER.slice(0, ORDER.indexOf(MAX_ASSISTANT_ACCESS[app]) + 1);
}

/** `access`, lowered to the app's ceiling when it is above it. */
export function clampAssistantAccess(
  app: AppIntegration,
  access: AssistantAccess,
): AssistantAccess {
  const max = MAX_ASSISTANT_ACCESS[app];
  return ORDER.indexOf(access) > ORDER.indexOf(max) ? max : access;
}
