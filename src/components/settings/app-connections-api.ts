// Thin fetch wrapper for the /api/app-connections routes, in the shape of
// src/components/settings/credentials-api.ts. Dates arrive as ISO strings.

import {
  getActiveWorkspaceId,
  WORKSPACE_HEADER_NAME,
} from "@/lib/client/active-workspace";
import type {
  AppIntegration,
  AssistantAccess,
} from "@/generated/prisma/client";
import type { IntegrationErrorCode } from "@/lib/dashboards/integrations/core/errors";

export interface AppConnectionDto {
  id: string;
  app: AppIntegration;
  label: string;
  baseUrl: string;
  publicUrl: string | null;
  maskedHint: string;
  username: string | null;
  proxyAuth: "basic" | "bearer" | null;
  proxyUsername: string | null;
  allowInsecureTls: boolean;
  agentAccess: AssistantAccess;
  isValid: boolean | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AppConnectionTestDto {
  ok: boolean;
  errorCode: IntegrationErrorCode | null;
  version: string | null;
  authVerified: boolean;
  connection: AppConnectionDto;
}

export interface CreateAppConnectionInput {
  app: AppIntegration;
  label: string;
  baseUrl: string;
  publicUrl?: string;
  apiKey?: string;
  username?: string;
  password?: string;
  proxyUsername?: string;
  proxyPassword?: string;
  proxyToken?: string;
  allowInsecureTls: boolean;
  agentAccess?: AssistantAccess;
}

/** Secret fields left out keep the stored value; "" clears one. */
export type UpdateAppConnectionInput = Partial<
  Omit<CreateAppConnectionInput, "app">
>;

export class ApiError extends Error {
  fieldErrors?: Record<string, string>;
  status: number;
  /** Machine-readable `error` string of the response, e.g. APP_SECRET_REQUIRED. */
  code?: string;
  /** The field a 409 APP_SECRET_REQUIRED asks to be entered again. */
  field?: string;

  constructor(
    message: string,
    status: number,
    fieldErrors?: Record<string, string>,
    code?: string,
    field?: string,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fieldErrors = fieldErrors;
    this.code = code;
    this.field = field;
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
    let field: string | undefined;
    try {
      const body = await res.json();
      if (typeof body?.error === "string") {
        message = body.message ?? body.error;
        code = body.error;
        if (typeof body.field === "string") field = body.field;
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
    throw new ApiError(message, res.status, fieldErrors, code, field);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const appConnectionsApi = {
  list: () => request<AppConnectionDto[]>("/api/app-connections"),
  create: (input: CreateAppConnectionInput) =>
    request<AppConnectionDto>("/api/app-connections", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  update: (id: string, input: UpdateAppConnectionInput) =>
    request<AppConnectionDto>(`/api/app-connections/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  test: (id: string) =>
    request<AppConnectionTestDto>(`/api/app-connections/${id}/test`, {
      method: "POST",
    }),
  remove: (id: string) =>
    request<void>(`/api/app-connections/${id}`, { method: "DELETE" }),
};
