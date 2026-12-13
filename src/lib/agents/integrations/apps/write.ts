import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AppIntegration } from "@/generated/prisma/client";
import { clampAssistantAccess } from "@/lib/agents/app-access";
import {
  buildDefinition,
  connectionArg,
  errorResult,
  jsonResult,
} from "@/lib/agents/integrations/apps/shared";
import type { AppToolDefinition } from "@/lib/agents/integrations/catalog";
import {
  createConnectionClient,
  invalidateConnectionCache,
  type ConnectionClient,
  type ResolvedConnection,
} from "@/lib/dashboards/integrations/core/client";
import { IntegrationError } from "@/lib/dashboards/integrations/core/errors";
import { db } from "@/lib/db";
import { recordActivity } from "@/lib/services/activity";
import { getResolved } from "@/lib/services/app-connections";

// The write wrapper of the app tools (plan sections 4.d, 4.e, 4.g, 8). Every
// write tool goes through `writeTool`, which adds, around the tool's own
// `execute`:
//   - a journal: the same call already made in this run (an earlier attempt of
//     it, or the model repeating itself) is answered from the stored step and
//     never sent again;
//   - a cap on the writes one run may make, counted from stored steps so a
//     retry cannot reset it;
//   - a live re-check of the connection's assistant access;
//   - an Activity row and a cache invalidation after a request that was sent.
// The journal and the cap read `posted` back from each step's `resultText`, so
// every result this wrapper returns carries it.

/** Upstream writes one run may make, over all write tools. */
export const APP_WRITE_CALLS_PER_RUN = 5;

export interface WriteOutcome {
  /** The write request was dispatched (a refusal by auth creates nothing: false). */
  posted: boolean;
  /** The outcome is a success: done, already done, or refused by policy. */
  ok: boolean;
  /** The model-facing result; an `ok: false` result carries an `error`. */
  result: Record<string, unknown>;
  /** A short English line for the Activity row. No secrets, no URLs. */
  details?: string;
}

const DETAILS_MAX = 200;

function parseResult(text: string | null): Record<string, unknown> | null {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** A stored write step with its result read back. */
export interface EarlierWrite {
  step: {
    toolName: string | null;
    toolScope: string | null;
    argsJson: unknown;
  };
  /**
   * The stored result as an object. A result that cannot be read (truncated)
   * reads as `{ posted: true, error: "UNREADABLE_RESULT" }`: fail closed.
   */
  body: Record<string, unknown>;
}

/**
 * The write steps already stored for this run, over every tool that writes
 * (the app tools and external MCP tools share one scope, `apps:write`, and so
 * one journal and one cap). Retries keep the steps, so both survive a retried
 * run. Fail closed: a write step whose stored result cannot be read (it was
 * truncated) may have posted, so it counts and blocks a repeat. The
 * runtime's own "bad call" records have no scope and are not selected.
 */
export async function loadEarlierWrites(ctx: {
  workspaceId: string;
  runId: string;
}): Promise<EarlierWrite[]> {
  const steps = await db.agentRunStep.findMany({
    where: {
      workspaceId: ctx.workspaceId,
      runId: ctx.runId,
      kind: "TOOL_CALL",
      toolScope: "apps:write",
    },
    select: {
      toolName: true,
      toolScope: true,
      argsJson: true,
      resultText: true,
    },
  });
  return steps.map((step) => ({
    step,
    body: parseResult(step.resultText) ?? {
      posted: true,
      error: "UNREADABLE_RESULT",
    },
  }));
}

function result(
  body: Record<string, unknown> & { posted: boolean },
  ok: boolean,
): CallToolResult {
  return ok ? jsonResult(body) : errorResult(body);
}

export function writeTool<Shape extends z.ZodRawShape>(options: {
  name: string;
  apps: readonly AppIntegration[];
  description: string;
  fields: Shape;
  /** A cross-field rule over the parsed arguments. */
  refine?: (args: z.infer<z.ZodObject<Shape>>) => boolean;
  /** Equal for two calls that mean the same write, whatever their key order. */
  canonical(args: z.infer<z.ZodObject<Shape>>): unknown;
  execute(
    client: ConnectionClient,
    args: z.infer<z.ZodObject<Shape>>,
    connection: ResolvedConnection,
  ): Promise<WriteOutcome>;
}): AppToolDefinition {
  const { name, apps, description, fields, refine, canonical, execute } =
    options;
  return {
    name,
    apps,
    access: "WRITE",
    bind(connections) {
      const base = z
        .object({ connectionId: connectionArg(connections), ...fields })
        .strict();
      const schema = refine
        ? base.refine((args) =>
            refine(args as unknown as z.infer<z.ZodObject<Shape>>),
          )
        : base;
      type Parsed = { connectionId: string } & z.infer<z.ZodObject<Shape>>;
      const keyOf = (args: Parsed) => {
        const { connectionId, ...rest } = args;
        return JSON.stringify([
          connectionId,
          canonical(rest as unknown as z.infer<z.ZodObject<Shape>>),
        ]);
      };

      return {
        name,
        scope: "apps:write",
        readOnly: false,
        definition: buildDefinition(name, description, base, connections),
        async invoke(rawArgs, ctx) {
          // 1. Parse, before any database read or fetch.
          const parsed = schema.safeParse(rawArgs);
          if (!parsed.success) {
            return errorResult({ error: "INVALID_ARGUMENTS", posted: false });
          }
          const args = parsed.data as unknown as Parsed;
          const { connectionId, ...rest } = args;
          const key = keyOf(args);

          const earlier = await loadEarlierWrites(ctx);

          // 2. Journal: the same write already made in this run.
          let done: Record<string, unknown> | null = null;
          let uncertain: Record<string, unknown> | null = null;
          for (const { step, body } of earlier) {
            if (step.toolName !== name || body.posted !== true) continue;
            const before = schema.safeParse(step.argsJson);
            if (!before.success || keyOf(before.data as Parsed) !== key) {
              continue;
            }
            if (!("error" in body)) done = body;
            else uncertain = body;
          }
          if (done) {
            return jsonResult({
              outcome: "already_done_in_earlier_attempt",
              previous: done,
              posted: false,
            });
          }
          if (uncertain) {
            return jsonResult({
              outcome: "uncertain_earlier_attempt",
              previous: uncertain,
              posted: false,
            });
          }

          // 3. Cap.
          const postedCount = earlier.filter(
            ({ body }) => body.posted === true,
          ).length;
          if (postedCount >= APP_WRITE_CALLS_PER_RUN) {
            return errorResult({ error: "WRITE_LIMIT_REACHED", posted: false });
          }

          // 4. Live access: it may have been lowered since the run started.
          const row = await db.appConnection.findFirst({
            where: { id: connectionId, workspaceId: ctx.workspaceId },
            select: { app: true, agentAccess: true, label: true },
          });
          if (!row || !apps.includes(row.app)) {
            return errorResult({
              error: "CONNECTION_NOT_FOUND",
              posted: false,
            });
          }
          if (clampAssistantAccess(row.app, row.agentAccess) !== "WRITE") {
            return errorResult({ error: "ACCESS_REVOKED", posted: false });
          }

          // 5. Execute.
          let outcome: WriteOutcome;
          try {
            const connection = await getResolved(ctx.workspaceId, connectionId);
            if (!connection || !apps.includes(connection.app)) {
              return errorResult({
                error: "CONNECTION_NOT_FOUND",
                posted: false,
              });
            }
            outcome = await execute(
              createConnectionClient(connection),
              rest as unknown as z.infer<z.ZodObject<Shape>>,
              connection,
            );
          } catch (error) {
            // Only the stable code and the label: never the base URL or the
            // message. An error thrown out of `execute` means nothing was sent.
            if (error instanceof IntegrationError) {
              return errorResult({
                error: error.code,
                connection: row.label,
                posted: false,
              });
            }
            throw error;
          }

          // 6. After a request that was sent, whatever it came to.
          if (outcome.posted) {
            if (outcome.ok) invalidateConnectionCache(connectionId);
            await recordActivity(ctx.workspaceId, {
              operatorId: ctx.tokenId,
              operatorName: ctx.tokenName,
              action: "request",
              entityType: "app_connection",
              entityId: connectionId,
              entityLabel: row.label,
              details: (outcome.details ?? name).slice(0, DETAILS_MAX),
            });
          }
          return result(
            { ...outcome.result, posted: outcome.posted },
            outcome.ok,
          );
        },
      };
    },
  };
}
