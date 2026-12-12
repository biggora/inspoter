import type { AppIntegration } from "@/generated/prisma/client";
import type { AgentToolBinding } from "@/lib/agents/tools";

// The app tools an agent run may be offered (plan section 4.c). Slice A1 fills
// the list; until then it is empty and no run gets an app tool.

/** One connection the run may use, as the snapshot stored it. */
export interface RunAppConnection {
  id: string;
  app: AppIntegration;
  label: string;
  access: "READ" | "WRITE";
}

export interface AppToolDefinition {
  /** snake_case, ^[a-zA-Z0-9_-]{1,64}$, no "__". */
  name: string;
  apps: readonly AppIntegration[];
  /** READ needs the apps:read scope, WRITE needs apps:write. */
  access: "READ" | "WRITE";
  /**
   * Builds the binding for this run; `connections` is non-empty and already
   * filtered to the apps and access the tool needs. Every bound tool must take
   * a required `connectionId` constrained to exactly these connections (plan
   * section 4.c) — documented here, enforced by the tools themselves.
   */
  bind(connections: readonly RunAppConnection[]): AgentToolBinding;
}

export const APP_TOOL_CATALOG: readonly AppToolDefinition[] = [];

export const APP_TOOL_NAMES: readonly string[] = APP_TOOL_CATALOG.map(
  (tool) => tool.name,
);
