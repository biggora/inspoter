// Thin fetch wrapper for the /api/webhook-tokens routes (backend-dev-owned,
// src/app/api/webhook-tokens/**). Mirrors src/components/workspace/api.ts.
// JSON-serialized entries have date fields as ISO strings.

import {
  getActiveWorkspaceId,
  WORKSPACE_HEADER_NAME,
} from "@/lib/client/active-workspace";
import type { TokenScope } from "@/lib/mcp/scopes";

export interface WebhookTokenDto {
  id: string;
  name: string;
  tokenPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  /** MCP permissions; empty means the token can only post webhooks. */
  scopes: TokenScope[];
}

/** An agent an API token created or edited (FR-AGT-007). */
export interface EditedAgentDto {
  id: string;
  name: string;
}

export interface CreatedWebhookTokenDto {
  id: string;
  token: string;
  prefix: string;
}

export class ApiError extends Error {
  fieldErrors?: Record<string, string>;

  constructor(message: string, fieldErrors?: Record<string, string>) {
    super(message);
    this.name = "ApiError";
    this.fieldErrors = fieldErrors;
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
    try {
      const body = await res.json();
      if (typeof body?.error === "string") {
        message = body.error;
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
    throw new ApiError(message, fieldErrors);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const webhookTokensApi = {
  list: () => request<WebhookTokenDto[]>("/api/webhook-tokens"),
  create: (name: string, scopes: TokenScope[]) =>
    request<CreatedWebhookTokenDto>("/api/webhook-tokens", {
      method: "POST",
      body: JSON.stringify({ name, scopes }),
    }),
  updateScopes: (id: string, scopes: TokenScope[]) =>
    request<WebhookTokenDto>(`/api/webhook-tokens/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ scopes }),
    }),
  editedAgents: (id: string) =>
    request<EditedAgentDto[]>(`/api/webhook-tokens/${id}/edited-agents`),
  revoke: (id: string) =>
    request<void>(`/api/webhook-tokens/${id}`, { method: "DELETE" }),
  rotate: (id: string) =>
    request<CreatedWebhookTokenDto>(`/api/webhook-tokens/${id}/rotate`, {
      method: "POST",
    }),
  removePermanently: (id: string) =>
    request<void>(`/api/webhook-tokens/${id}?permanent=true`, {
      method: "DELETE",
    }),
};
