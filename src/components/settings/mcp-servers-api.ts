// Thin fetch wrapper for the /api/mcp-servers routes, in the shape of
// app-connections-api.ts. Dates arrive as ISO strings.

import type { AssistantAccess } from "@/generated/prisma/client";
import {
  getActiveWorkspaceId,
  WORKSPACE_HEADER_NAME,
} from "@/lib/client/active-workspace";
import type { McpErrorCode } from "@/lib/net/mcp-fetch";

export type { McpErrorCode };

/** Every code the UI has a localised message for (`integrations.mcp.errors`). */
export const MCP_MESSAGE_CODES = [
  "MCP_UNREACHABLE",
  "MCP_TIMEOUT",
  "MCP_AUTH_FAILED",
  "MCP_PROTOCOL",
  "MCP_TOO_LARGE",
  "MCP_ABORTED",
  "MCP_PREFIX_CONFLICT",
  "MCP_TOKEN_REQUIRED",
  "MCP_TOKEN_IS_INSPOTER_TOKEN",
  "MCP_TOOL_CHANGED",
  "MCP_TOOL_UNKNOWN",
  "MCP_CREDENTIALS_UNAVAILABLE",
  "MCP_SERVER_NOT_FOUND",
] as const;
export type McpMessageCode = (typeof MCP_MESSAGE_CODES)[number];

export function isMcpMessageCode(value: unknown): value is McpMessageCode {
  return (MCP_MESSAGE_CODES as readonly unknown[]).includes(value);
}

export type McpToolAccess = "READ" | "WRITE";

export interface McpServerDto {
  id: string;
  label: string;
  prefix: string;
  url: string;
  headerName: string | null;
  maskedHint: string;
  allowInsecureTls: boolean;
  agentAccess: AssistantAccess;
  isValid: boolean | null;
  lastCheckedAt: string | null;
  lastError: McpErrorCode | null;
  toolsRefreshedAt: string | null;
  toolCount: number;
  enabledCount: number;
  changedCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface McpToolDto {
  name: string;
  description: string;
  inputSchema: Record<string, unknown> | null;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  schemaHash: string;
  enableable: boolean;
  reason?:
    "SCHEMA_TOO_LARGE" | "INVALID_NAME" | "INVALID_SCHEMA" | "NAME_CONFLICT";
  exposedName: string;
  enabled: { access: McpToolAccess; state: "ACTIVE" | "CHANGED" } | null;
}

export interface McpMissingToolDto {
  name: string;
  missing: true;
  access: McpToolAccess;
  state: "CHANGED";
}

export interface McpServerDetailDto extends McpServerDto {
  tools: McpToolDto[];
  missingTools: McpMissingToolDto[];
}

export type McpRefreshDto =
  { ok: true; server: McpServerDetailDto } | { ok: false; code: McpErrorCode };

export interface CreateMcpServerInput {
  label: string;
  prefix: string;
  url: string;
  token: string;
  headerName?: string;
  allowInsecureTls?: boolean;
  agentAccess?: AssistantAccess;
}

/**
 * An omitted field keeps its value. `token` cannot be empty (omit it to keep
 * the saved one); `headerName: ""` clears the custom header.
 */
export type UpdateMcpServerInput = Partial<CreateMcpServerInput>;

export interface McpToolSelection {
  name: string;
  access: McpToolAccess;
  schemaHash: string;
}

export class ApiError extends Error {
  fieldErrors?: Record<string, string>;
  status: number;
  /** The typed `{ error: "<CODE>" }` of the response, when it had one. */
  code?: string;

  constructor(
    message: string,
    status: number,
    fieldErrors?: Record<string, string>,
    code?: string,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fieldErrors = fieldErrors;
    this.code = code;
  }
}

interface ZodIssueLike {
  path?: Array<string | number>;
  message: string;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      [WORKSPACE_HEADER_NAME]: getActiveWorkspaceId() ?? "",
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    let message = "Something went wrong. Try again.";
    let fieldErrors: Record<string, string> | undefined;
    let code: string | undefined;
    try {
      const body = await res.json();
      if (typeof body?.error === "string") {
        code = body.error;
        message = body.message ?? body.error;
      } else if (Array.isArray(body?.error)) {
        fieldErrors = {};
        for (const issue of body.error as ZodIssueLike[]) {
          const key = issue.path?.[0];
          if (typeof key === "string" && !fieldErrors[key]) {
            fieldErrors[key] = issue.message;
          }
        }
        message = (body.error as ZodIssueLike[])[0]?.message ?? message;
      }
    } catch {
      // Non-JSON error body — fall back to the generic message above.
    }
    throw new ApiError(message, res.status, fieldErrors, code);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const mcpServersApi = {
  list: () => request<McpServerDto[]>("/api/mcp-servers"),
  get: (id: string) => request<McpServerDetailDto>(`/api/mcp-servers/${id}`),
  create: (input: CreateMcpServerInput) =>
    request<McpServerDto>("/api/mcp-servers", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  update: (id: string, input: UpdateMcpServerInput) =>
    request<McpServerDto>(`/api/mcp-servers/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  remove: (id: string) =>
    request<void>(`/api/mcp-servers/${id}`, { method: "DELETE" }),
  refresh: (id: string) =>
    request<McpRefreshDto>(`/api/mcp-servers/${id}/refresh`, {
      method: "POST",
    }),
  /** Full replace of the allowlist. */
  setTools: (id: string, tools: McpToolSelection[]) =>
    request<McpServerDetailDto>(`/api/mcp-servers/${id}/tools`, {
      method: "PUT",
      body: JSON.stringify({ tools }),
    }),
};
