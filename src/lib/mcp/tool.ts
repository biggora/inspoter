import type {
  CallToolResult,
  McpServer,
  ToolCallback,
} from "@modelcontextprotocol/server";
import type { z } from "zod";
import type { McpScope, TokenOnlyScope, TokenScope } from "@/lib/mcp/scopes";
import { jsonToolResult } from "@/lib/mcp/result";
import { toToolError } from "@/lib/mcp/errors";

// Every tool is a workspace-scoped read or write against the existing service
// layer. `defineTool` keeps the individual tool files down to a schema plus a
// service call: JSON serialization, error mapping and the scope tag live here.

export interface McpToolContext {
  workspaceId: string;
  scopes: readonly McpScope[];
  /**
   * Presenting token's id. Stands in for an operator id where a row records
   * its author — a kanban comment, for instance — so authorship survives a
   * rename and two tokens sharing a name stay distinct.
   *
   * An in-app agent run presents `agent:<agentId>` here; the columns this
   * reaches (KanbanComment.authorOperatorId) are plain strings without a
   * foreign key, so a non-operator author is representable.
   */
  tokenId: string;
  /** Presenting token's name — what a tool writes as the author of its work. */
  tokenName: string;
}

/**
 * What a token-only tool handler receives: the same fields as McpToolContext,
 * but `scopes` may carry the token-only scopes. McpToolContext.scopes stays
 * `McpScope[]`, so nothing on the agent path can ever hold one.
 */
export interface TokenToolContext extends Omit<McpToolContext, "scopes"> {
  scopes: readonly TokenScope[];
}

export interface McpToolDefinition {
  name: string;
  scope: McpScope;
  /**
   * The metadata below is published on the definition, not hidden inside
   * `register`, so a caller that is not an MCP server — the in-app agent
   * runtime in `src/lib/agents/tools.ts` — can advertise the same catalogue to
   * a model and invoke it directly. `register` passes exactly `invoke` to the
   * SDK, so `/api/mcp` behaviour is unchanged by their presence.
   */
  title: string;
  description: string;
  readOnly: boolean;
  inputSchema: z.ZodObject;
  invoke: (args: unknown, ctx: McpToolContext) => Promise<CallToolResult>;
  register: (server: McpServer, ctx: McpToolContext) => void;
}

/**
 * A tool only a bearer token can reach. Its scope is not an MCP_SCOPE, so the
 * type is not assignable to McpToolDefinition and cannot enter ALL_TOOLS (the
 * catalogue an in-app agent selects from): typecheck stops it.
 */
export interface TokenOnlyToolDefinition {
  name: string;
  scope: TokenOnlyScope;
  title: string;
  description: string;
  readOnly: boolean;
  inputSchema: z.ZodObject;
  invoke: (args: unknown, ctx: TokenToolContext) => Promise<CallToolResult>;
  register: (server: McpServer, ctx: TokenToolContext) => void;
}

interface ToolConfig<
  TSchema extends z.ZodObject,
  TScope extends string,
  TContext extends { workspaceId: string },
> {
  name: string;
  scope: TScope;
  title: string;
  description: string;
  inputSchema: TSchema;
  /** false for the three mutating tools, so clients can prompt first. */
  readOnly: boolean;
  /** True when repeating the same arguments cannot create another effect. */
  idempotent?: boolean;
  handler: (args: z.output<TSchema>, ctx: TContext) => Promise<unknown>;
}

function buildTool<
  TSchema extends z.ZodObject,
  TScope extends string,
  TContext extends { workspaceId: string },
>(config: ToolConfig<TSchema, TScope, TContext>) {
  const invoke = async (
    args: unknown,
    ctx: TContext,
  ): Promise<CallToolResult> => {
    try {
      return jsonToolResult(
        await config.handler(args as z.output<TSchema>, ctx),
      );
    } catch (error) {
      return toToolError(error, {
        workspaceId: ctx.workspaceId,
        toolName: config.name,
      });
    }
  };

  return {
    name: config.name,
    scope: config.scope,
    title: config.title,
    description: config.description,
    readOnly: config.readOnly,
    inputSchema: config.inputSchema,
    invoke,
    register(server: McpServer, ctx: TContext) {
      const callback = (args: unknown): Promise<CallToolResult> =>
        invoke(args, ctx);

      server.registerTool(
        config.name,
        {
          title: config.title,
          description: config.description,
          inputSchema: config.inputSchema,
          annotations: {
            readOnlyHint: config.readOnly,
            destructiveHint: false,
            idempotentHint: config.idempotent ?? config.readOnly,
          },
        },
        // `ToolCallback<TSchema>` is a conditional type over the schema
        // generic, which TypeScript cannot resolve while TSchema is still
        // unbound; the runtime shape is exactly what the SDK calls.
        callback as ToolCallback<TSchema>,
      );
    },
  };
}

export function defineTool<TSchema extends z.ZodObject>(
  config: ToolConfig<TSchema, McpScope, McpToolContext>,
): McpToolDefinition {
  return buildTool(config);
}

export function defineTokenOnlyTool<TSchema extends z.ZodObject>(
  config: ToolConfig<TSchema, TokenOnlyScope, TokenToolContext>,
): TokenOnlyToolDefinition {
  return buildTool(config);
}
