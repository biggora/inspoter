import type { CallToolResult } from "@modelcontextprotocol/server";
import { env } from "@/lib/config/env";
import {
  APP_WRITE_CALLS_PER_RUN,
  loadEarlierWrites,
} from "@/lib/agents/integrations/apps/write";
import { scrubText } from "@/lib/agents/step-text";
import { canonicalValue } from "@/lib/agents/integrations/mcp/naming";
import {
  McpConnectError,
  type McpSession,
} from "@/lib/agents/integrations/mcp/session";
import type { AgentToolBinding } from "@/lib/agents/tools";
import type { McpClient } from "@/lib/net/mcp-client";
import { McpError } from "@/lib/net/mcp-fetch";
import { recordActivity } from "@/lib/services/activity";
import {
  getResolved,
  type ResolvedMcpServer,
} from "@/lib/services/mcp-servers";

// The tools of external MCP servers as agent tool bindings (slice B2, plan
// sections 4.c-4.e). A binding never throws: every failure becomes an error
// result carrying a stable code and the server's label, never its URL, its
// token or what it said. The runtime would otherwise store `error.message`.
//
// A READ tool is a plain pass-through. A WRITE tool goes through the same
// journal and the same cap as the app write tools (apps/write.ts): both are
// read from the stored steps of scope `apps:write`, so they count together.
// The text of a write step is an envelope this module writes itself, so what a
// server says can never forge the `posted` flag the journal reads back.

/** What one run knows of one tool it may call. */
export interface BoundMcpTool {
  /** The name on the server. */
  name: string;
  /** The name the model sees. */
  exposedName: string;
  access: "READ" | "WRITE";
  description: string;
  inputSchema: Record<string, unknown>;
  schemaHash: string;
}

export interface BoundMcpServer {
  serverId: string;
  label: string;
  tools: BoundMcpTool[];
}

/** The largest argument object (as JSON) a tool call may send. */
export const MCP_ARGS_MAX_BYTES = 64 * 1024;
const LABEL_MAX = 80;
const DETAILS_MAX = 200;
const TRUNCATED_NOTE = "\n[truncated]";

function textResult(text: string, isError: boolean): CallToolResult {
  return { content: [{ type: "text", text }], ...(isError ? { isError } : {}) };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The server's text, flattened the way toolResultToText flattens a result. */
function flatten(result: unknown): string {
  const content = isPlainObject(result) ? result.content : undefined;
  if (!Array.isArray(content)) return "";
  return content
    .map((block: unknown) => {
      if (!isPlainObject(block)) return "[unknown]";
      if (block.type === "text" && typeof block.text === "string") {
        // A step row cannot hold U+0000: see agents/step-text.ts.
        return scrubText(block.text);
      }
      return `[${typeof block.type === "string" ? block.type.slice(0, 32) : "unknown"}]`;
    })
    .join("\n");
}

function codeOf(error: unknown): string {
  if (error instanceof McpError || error instanceof McpConnectError) {
    return error.code;
  }
  return "MCP_PROTOCOL";
}

/**
 * The write step's text. Both caps that cut a tool's text (what the model
 * sees, what a step row keeps) must leave it whole: a cut envelope cannot be
 * read back, and an unreadable write counts as posted and blocks a retry.
 */
function envelope(body: Record<string, unknown>, serverText?: string): string {
  const limit = Math.min(
    env.AGENT_TOOL_RESULT_MAX_CHARS,
    env.AGENT_STEP_PAYLOAD_MAX_CHARS,
  );
  let text = serverText;
  for (;;) {
    const json = JSON.stringify(
      text === undefined ? body : { ...body, result: text },
    );
    if (json.length <= limit || !text) return json;
    // JSON escaping inflates the text, so shrink until the whole thing fits.
    const over = json.length - limit;
    text = text.slice(
      0,
      Math.max(0, text.length - over - TRUNCATED_NOTE.length),
    );
    text += TRUNCATED_NOTE;
    if (text.length <= TRUNCATED_NOTE.length) text = "";
  }
}

interface Step {
  toolName: string | null;
  argsJson: unknown;
}

function sameCall(step: Step, exposedName: string, key: string): boolean {
  return (
    step.toolName === exposedName &&
    JSON.stringify(canonicalValue(step.argsJson ?? {})) === key
  );
}

export function createMcpBindings(input: {
  workspaceId: string;
  servers: readonly BoundMcpServer[];
  session: McpSession;
}): AgentToolBinding[] {
  const { workspaceId, session } = input;
  const bindings: AgentToolBinding[] = [];

  for (const server of input.servers) {
    const label = server.label.replace(/\s+/g, " ").trim().slice(0, LABEL_MAX);
    for (const tool of server.tools) {
      const base: Omit<AgentToolBinding, "invoke"> = {
        name: tool.exposedName,
        scope: tool.access === "READ" ? "apps:read" : "apps:write",
        readOnly: tool.access === "READ",
        definition: {
          name: tool.exposedName,
          description: `[External tool from "${label}"] ${tool.description}`,
          // Always an object: a provider rejects any other root.
          inputSchema: { ...tool.inputSchema, type: "object" },
        },
      };

      const readInvoke: AgentToolBinding["invoke"] = async (rawArgs) => {
        if (!isPlainObject(rawArgs) || tooLarge(rawArgs)) {
          return textResult(
            JSON.stringify({ error: "INVALID_ARGUMENTS", server: label }),
            true,
          );
        }
        try {
          const client = await session.client(server.serverId);
          let result: CallToolResult;
          try {
            result = await client.callTool(tool.name, rawArgs);
          } catch (error) {
            await session.discard(server.serverId);
            throw error;
          }
          return textResult(flatten(result), result.isError === true);
        } catch (error) {
          return textResult(
            JSON.stringify({ error: codeOf(error), server: label }),
            true,
          );
        }
      };

      const writeInvoke: AgentToolBinding["invoke"] = async (rawArgs, ctx) => {
        // After a request that was sent, whatever it came to.
        async function posted(
          outcome: string,
          extra: Record<string, unknown> = {},
          serverText?: string,
        ): Promise<CallToolResult> {
          try {
            await recordActivity(ctx.workspaceId, {
              operatorId: ctx.tokenId,
              operatorName: ctx.tokenName,
              action: "tool_call",
              entityType: "mcp_server",
              entityId: server.serverId,
              entityLabel: label,
              details: `Called ${tool.name}`.slice(0, DETAILS_MAX),
            });
          } catch {
            // Recording is best effort; the write already happened.
          }
          return textResult(
            envelope(
              { outcome, posted: true, server: label, ...extra },
              serverText,
            ),
            outcome !== "done",
          );
        }

        // Set once the request has gone out: after that, whatever happens, it
        // may have taken effect.
        let dispatched = false;
        const notPosted = (error: string) =>
          textResult(envelope({ posted: false, server: label, error }), true);
        try {
          // 1. Arguments, before any database read or connection.
          if (!isPlainObject(rawArgs) || tooLarge(rawArgs)) {
            return notPosted("INVALID_ARGUMENTS");
          }
          const key = JSON.stringify(canonicalValue(rawArgs));

          // 2. Journal: the same write already made in this run. A definite
          // success and an unknown outcome both block it; a failure the
          // server reported does not.
          const earlier = await loadEarlierWrites(ctx);
          let done = false;
          let uncertain = false;
          for (const { step, body } of earlier) {
            if (body.posted !== true) continue;
            if (!sameCall(step, tool.exposedName, key)) continue;
            if (body.outcome === "done") done = true;
            else if (body.outcome !== "failed") uncertain = true;
          }
          if (done || uncertain) {
            return textResult(
              envelope({
                outcome: done
                  ? "already_done_in_earlier_attempt"
                  : "uncertain_earlier_attempt",
                posted: false,
                server: label,
              }),
              false,
            );
          }

          // 3. Cap, shared with the app write tools.
          const postedCount = earlier.filter(
            ({ body }) => body.posted === true,
          ).length;
          if (postedCount >= APP_WRITE_CALLS_PER_RUN) {
            return notPosted("WRITE_LIMIT_REACHED");
          }

          // 4. Live check: the grant or the tool may have changed since the
          // run started.
          let live: ResolvedMcpServer | null;
          try {
            live = await getResolved(workspaceId, server.serverId);
          } catch {
            return notPosted("CREDENTIALS_UNAVAILABLE");
          }
          const liveTool = live?.tools.find((t) => t.name === tool.name);
          if (
            !live ||
            live.agentAccess !== "WRITE" ||
            !liveTool ||
            liveTool.schemaHash !== tool.schemaHash
          ) {
            return notPosted("ACCESS_REVOKED");
          }

          // 5. Connect. Nothing has been sent yet, so any failure here may be
          // tried again later.
          let client: McpClient;
          try {
            client = await session.client(server.serverId, live);
          } catch (error) {
            return notPosted(codeOf(error));
          }

          // 6. Dispatch.
          dispatched = true;
          let result: CallToolResult;
          try {
            result = await client.callTool(tool.name, rawArgs);
          } catch (error) {
            await session.discard(server.serverId);
            // A refused credential created nothing; any other failure
            // (timeout, a cut connection, a 5xx) leaves it unknown.
            if (error instanceof McpError && error.code === "MCP_AUTH_FAILED") {
              return notPosted("MCP_AUTH_FAILED");
            }
            return await posted("uncertain", { error: codeOf(error) });
          }
          const failed = result.isError === true;
          return await posted(
            failed ? "failed" : "done",
            failed ? { isError: true } : {},
            flatten(result),
          );
        } catch {
          // Unexpected (the database, say). Never an exception to the runtime.
          return dispatched
            ? await posted("uncertain", { error: "INTERNAL" })
            : notPosted("INTERNAL");
        }
      };

      bindings.push({
        ...base,
        invoke: tool.access === "READ" ? readInvoke : writeInvoke,
      });
    }
  }
  return bindings;
}

function tooLarge(args: Record<string, unknown>): boolean {
  try {
    return Buffer.byteLength(JSON.stringify(args), "utf8") > MCP_ARGS_MAX_BYTES;
  } catch {
    return true;
  }
}
