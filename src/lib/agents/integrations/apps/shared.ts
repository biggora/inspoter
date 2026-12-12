import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AppIntegration } from "@/generated/prisma/client";
import type {
  AppToolDefinition,
  RunAppConnection,
} from "@/lib/agents/integrations/catalog";
import type { AgentToolContext } from "@/lib/agents/tools";
import {
  createConnectionClient,
  type ConnectionClient,
  type ResolvedConnection,
} from "@/lib/dashboards/integrations/core/client";
import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import { getResolved } from "@/lib/services/app-connections";

// What every app tool shares (plan section 4.c). The schema and the description
// are built per run, inside `bind`, from that run's connections: they name the
// connection ids and labels of one workspace, so they must never sit in a cache
// keyed by tool name.

const LABEL_MAX = 80;

export function jsonResult(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

export function errorResult(value: unknown): CallToolResult {
  return { ...jsonResult(value), isError: true };
}

/** A required `connectionId` that only accepts the ids bound for this run. */
export function connectionArg(connections: readonly RunAppConnection[]) {
  return z.enum(connections.map((connection) => connection.id) as [string]);
}

function describeConnections(connections: readonly RunAppConnection[]) {
  const list = connections
    .map(
      (c) =>
        `${c.id} = ${c.label.replace(/\s+/g, " ").trim().slice(0, LABEL_MAX)}`,
    )
    .join("; ");
  return `Connections: ${list}`;
}

export function buildDefinition(
  name: string,
  description: string,
  schema: z.ZodObject,
  connections: readonly RunAppConnection[],
) {
  return {
    name,
    description: `${description} ${describeConnections(connections)}`,
    // `io: "input"` as in tools.ts: a defaulted field is not required.
    inputSchema: z.toJSONSchema(schema, { io: "input" }) as Record<
      string,
      unknown
    >,
  };
}

/**
 * Runs `fn` against one connection of this workspace. The id was already
 * constrained to the bound enum by the caller's schema; the lookup and the app
 * check here are the second line, for a connection that changed since.
 */
export async function runOnConnection(
  ctx: AgentToolContext,
  connectionId: string,
  apps: readonly AppIntegration[],
  fn: (client: ConnectionClient) => Promise<CallToolResult>,
): Promise<CallToolResult> {
  let connection: ResolvedConnection | null = null;
  try {
    connection = await getResolved(ctx.workspaceId, connectionId);
    if (!connection || !apps.includes(connection.app)) {
      return errorResult({ error: "CONNECTION_NOT_FOUND" });
    }
    return await fn(createConnectionClient(connection));
  } catch (error) {
    // Only the stable code and the label: never the base URL, the message
    // (it may name a host) or the upstream's own words.
    if (error instanceof IntegrationError) {
      return errorResult(
        connection
          ? { error: error.code, connection: connection.label }
          : { error: error.code },
      );
    }
    throw error;
  }
}

/**
 * A read-only tool over one or more connections. `fields` are the tool's own
 * arguments; `connectionId` is added per run. Arguments are parsed before any
 * database read or fetch.
 */
export function readTool<Shape extends z.ZodRawShape>(options: {
  name: string;
  apps: readonly AppIntegration[];
  description: string;
  fields: Shape;
  run(
    client: ConnectionClient,
    args: z.infer<z.ZodObject<Shape>>,
  ): Promise<CallToolResult>;
}): AppToolDefinition {
  const { name, apps, description, fields, run } = options;
  return {
    name,
    apps,
    access: "READ",
    bind(connections) {
      const schema = z
        .object({ connectionId: connectionArg(connections), ...fields })
        .strict();
      return {
        name,
        scope: "apps:read",
        readOnly: true,
        definition: buildDefinition(name, description, schema, connections),
        async invoke(args, ctx) {
          const parsed = schema.safeParse(args);
          if (!parsed.success) {
            return errorResult({ error: "INVALID_ARGUMENTS" });
          }
          const { connectionId, ...rest } = parsed.data as {
            connectionId: string;
          } & Record<string, unknown>;
          return runOnConnection(ctx, connectionId, apps, (client) =>
            run(client, rest as z.infer<z.ZodObject<Shape>>),
          );
        },
      };
    },
  };
}
