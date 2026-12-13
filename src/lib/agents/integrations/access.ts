import { z } from "zod";
import { AppIntegration } from "@/generated/prisma/client";
import { clampAssistantAccess } from "@/lib/agents/app-access";
import type { AgentScope } from "@/lib/agents/scopes";

// The access arithmetic of an agent run's app connections (FR-AGT-004, plan
// section 5). Pure: no database, so the same rules decide at run creation
// (what the snapshot stores) and at run start (what the resolver re-checks).
// Every combination can only narrow, never widen.

export type IntegrationAccess = "NONE" | "READ" | "WRITE";

const ORDER: readonly IntegrationAccess[] = ["NONE", "READ", "WRITE"];

export function minAccess(
  a: IntegrationAccess,
  b: IntegrationAccess,
): IntegrationAccess {
  return ORDER.indexOf(a) <= ORDER.indexOf(b) ? a : b;
}

/** What the agent's own scopes grant: apps:write beats apps:read. */
export function scopeAccessLevel(
  scopes: readonly AgentScope[],
): IntegrationAccess {
  if (scopes.includes("apps:write")) return "WRITE";
  if (scopes.includes("apps:read")) return "READ";
  return "NONE";
}

/**
 * The access one run gets on one connection: the lowest of the agent's scope,
 * the connection's ceiling (itself clamped to the app's), and READ for an
 * unattended scheduled run — nobody is there to see a write happen.
 */
export function effectiveAccess(input: {
  scopeLevel: IntegrationAccess;
  connectionAccess: IntegrationAccess;
  app: AppIntegration;
  trigger: "MANUAL" | "SCHEDULE" | "CHAT";
}): IntegrationAccess {
  const level = minAccess(
    input.scopeLevel,
    clampAssistantAccess(input.app, input.connectionAccess),
  );
  return input.trigger === "SCHEDULE" ? minAccess(level, "READ") : level;
}

const snapshotAppSchema = z.object({
  id: z.string().min(1),
  app: z.enum(AppIntegration),
  label: z.string(),
  access: z.enum(["READ", "WRITE"]),
});

const snapshotMcpToolSchema = z.object({
  /** The name on the server. */
  name: z.string().min(1),
  /** The name the model sees: <prefix>__<name>. */
  exposedName: z.string().min(1),
  schemaHash: z.string().min(1),
  access: z.enum(["READ", "WRITE"]),
});

const snapshotMcpServerSchema = z.object({
  serverId: z.string().min(1),
  label: z.string(),
  prefix: z.string(),
  access: z.enum(["READ", "WRITE"]),
  tools: z.array(snapshotMcpToolSchema),
});

// `mcp` is optional: a row written before external servers existed has only
// `apps` and must keep its app tools. Absent means no servers.
export const integrationSnapshotSchema = z.object({
  apps: z.array(snapshotAppSchema),
  mcp: z.array(snapshotMcpServerSchema).optional(),
});

export type IntegrationSnapshot = z.infer<typeof integrationSnapshotSchema>;
export type McpSnapshotServer = z.infer<typeof snapshotMcpServerSchema>;
export type McpSnapshotTool = z.infer<typeof snapshotMcpToolSchema>;

/** Whether an access level covers a tool of the given class. */
export function accessCoversTool(
  access: IntegrationAccess,
  toolAccess: "READ" | "WRITE",
): boolean {
  return toolAccess === "READ" ? access !== "NONE" : access === "WRITE";
}

/**
 * Reads AgentRun.snapshotIntegrations. Fails closed: the column default `{}`, a
 * legacy row or anything malformed means "no apps", never a guess.
 */
export function parseIntegrationSnapshot(json: unknown): IntegrationSnapshot {
  const parsed = integrationSnapshotSchema.safeParse(json);
  return parsed.success ? parsed.data : { apps: [] };
}
