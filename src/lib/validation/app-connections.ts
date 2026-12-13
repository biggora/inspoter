import { z } from "zod";
import { APP_META, INTEGRATION_APPS } from "@/lib/dashboards/integrations/meta";
import type { ConnectionSecret } from "@/lib/dashboards/integrations/core/meta";
import { AssistantAccess } from "@/generated/prisma/client";
import type { AppIntegration } from "@/generated/prisma/client";
import { VALIDATION_MESSAGES } from "@/lib/validation/error-map";

// Zod schemas for the app-connections API (/api/app-connections/**) — the single
// source of input validation, mirroring src/lib/validation/credentials.ts.

const LABEL_MAX = 100;
const BASE_URL_MAX = 500;
const SECRET_MAX = 512;

/** The secret fields a form can be missing (the bearer token is never required). */
export type SecretField =
  "apiKey" | "username" | "password" | "proxyUsername" | "proxyPassword";

/** The proxy fields a conflict is reported on. */
export type ProxyField = "proxyUsername" | "proxyPassword" | "proxyToken";

export const SECRET_FIELDS = [
  "apiKey",
  "username",
  "password",
  "proxyUsername",
  "proxyPassword",
  "proxyToken",
] as const;

/**
 * Canonical form of a base URL: an http(s) origin plus an optional path prefix
 * (an app behind a reverse proxy at /radarr), without credentials, query,
 * fragment or trailing slash. Null when it is none of that. The secret half of
 * a connection lives in the encrypted blob — a URL carrying `user:pass@` would
 * leak it into the plaintext column and the settings list.
 */
export function normalizeBaseUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || url.search || url.hash) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

const baseUrlField = z
  .string()
  .trim()
  .max(BASE_URL_MAX, {
    error: () => VALIDATION_MESSAGES.appConnection.baseUrlInvalid,
  })
  .refine((value) => normalizeBaseUrl(value) !== null, {
    error: () => VALIDATION_MESSAGES.appConnection.baseUrlInvalid,
  })
  .transform((value) => normalizeBaseUrl(value) as string);

// Optional: absent or "" means "same as baseUrl". The service stores null.
const publicUrlField = z
  .string()
  .trim()
  .max(BASE_URL_MAX, {
    error: () => VALIDATION_MESSAGES.appConnection.baseUrlInvalid,
  })
  .refine((value) => value === "" || normalizeBaseUrl(value) !== null, {
    error: () => VALIDATION_MESSAGES.appConnection.baseUrlInvalid,
  })
  .transform((value) =>
    value === "" ? "" : (normalizeBaseUrl(value) as string),
  );

const labelField = z
  .string()
  .trim()
  .min(1, { error: () => VALIDATION_MESSAGES.appConnection.labelRequired })
  .max(LABEL_MAX, {
    error: () => VALIDATION_MESSAGES.appConnection.labelTooLong,
  });

const secretText = z.string().max(SECRET_MAX, {
  error: () => VALIDATION_MESSAGES.appConnection.secretTooLong,
});

const appField = z.enum(INTEGRATION_APPS, {
  error: () => VALIDATION_MESSAGES.appConnection.appInvalid,
});

// Shape only: the per-app ceiling (MAX_ASSISTANT_ACCESS) is the service's check.
const agentAccessField = z.enum(AssistantAccess, {
  error: () => VALIDATION_MESSAGES.appConnection.agentAccessInvalid,
});

/**
 * The first secret field the app's auth kind requires and `secret` lacks, or
 * null when it is complete. The same rule validates a create (against the
 * input) and an update (against the merge of the stored secret and the patch).
 */
export function missingSecretField(
  app: AppIntegration,
  secret: ConnectionSecret,
): SecretField | null {
  const own = missingOwnField(app, secret);
  if (own) return own;
  // A proxy username and password only make sense together.
  if (secret.proxyUsername && !secret.proxyPassword) return "proxyPassword";
  if (secret.proxyPassword && !secret.proxyUsername) return "proxyUsername";
  return null;
}

function missingOwnField(
  app: AppIntegration,
  secret: ConnectionSecret,
): SecretField | null {
  const meta = APP_META[app];
  if (meta.authOptional) return null;
  switch (meta.auth) {
    case "apiKey":
      return secret.apiKey ? null : "apiKey";
    case "password":
      return secret.password ? null : "password";
    case "usernamePassword":
      if (!secret.username) return "username";
      return secret.password ? null : "password";
  }
}

/**
 * The first proxy field set, when the app already sends its own credential as
 * `Authorization` — both cannot use the header. Null when there is no clash.
 */
export function proxyConflictField(
  app: AppIntegration,
  secret: ConnectionSecret,
): ProxyField | null {
  if (!APP_META[app].usesAuthorizationHeader) return null;
  if (!(secret.apiKey || secret.username || secret.password)) return null;
  if (secret.proxyUsername) return "proxyUsername";
  if (secret.proxyPassword) return "proxyPassword";
  if (secret.proxyToken) return "proxyToken";
  return null;
}

const SECRET_MESSAGES: Record<SecretField, string> = {
  apiKey: VALIDATION_MESSAGES.appConnection.apiKeyRequired,
  username: VALIDATION_MESSAGES.appConnection.usernameRequired,
  password: VALIDATION_MESSAGES.appConnection.passwordRequired,
  proxyUsername: VALIDATION_MESSAGES.appConnection.proxyUsernameRequired,
  proxyPassword: VALIDATION_MESSAGES.appConnection.proxyPasswordRequired,
};

export function secretFieldMessage(
  field: SecretField | ProxyField,
  reason: "required" | "conflict" = "required",
): string {
  if (reason === "conflict") {
    return VALIDATION_MESSAGES.appConnection.proxyConflict;
  }
  return SECRET_MESSAGES[field as SecretField];
}

export const createAppConnectionSchema = z
  .object({
    app: appField,
    label: labelField,
    baseUrl: baseUrlField,
    publicUrl: publicUrlField.optional(),
    apiKey: secretText.optional(),
    username: secretText.optional(),
    password: secretText.optional(),
    proxyUsername: secretText.optional(),
    proxyPassword: secretText.optional(),
    proxyToken: secretText.optional(),
    allowInsecureTls: z.boolean().default(false),
    agentAccess: agentAccessField.optional(),
  })
  .superRefine((input, ctx) => {
    const field = missingSecretField(input.app, secretOf(input));
    if (field) {
      ctx.addIssue({
        code: "custom",
        path: [field],
        message: secretFieldMessage(field),
      });
    }
    const clash = proxyConflictField(input.app, secretOf(input));
    if (clash) {
      ctx.addIssue({
        code: "custom",
        path: [clash],
        message: secretFieldMessage(clash, "conflict"),
      });
    }
  });

// An update never changes the app, and a secret field left out keeps the stored
// value: renaming a connection or changing its path must not mean re-entering
// the API key. Moving to another origin does — the service then requires every
// stored secret value again. An empty string clears the field (allowed only
// where the app can run without it — checked by the service against the merged
// secret).
export const updateAppConnectionSchema = z.object({
  label: labelField.optional(),
  baseUrl: baseUrlField.optional(),
  publicUrl: publicUrlField.optional(),
  apiKey: secretText.optional(),
  username: secretText.optional(),
  password: secretText.optional(),
  proxyUsername: secretText.optional(),
  proxyPassword: secretText.optional(),
  proxyToken: secretText.optional(),
  allowInsecureTls: z.boolean().optional(),
  agentAccess: agentAccessField.optional(),
});

export type CreateAppConnectionInput = z.infer<
  typeof createAppConnectionSchema
>;
export type UpdateAppConnectionInput = z.infer<
  typeof updateAppConnectionSchema
>;

/** The secret fields of an input, empty strings dropped. */
export function secretOf(
  input: Partial<Record<(typeof SECRET_FIELDS)[number], string>>,
): ConnectionSecret {
  const secret: ConnectionSecret = {};
  for (const field of SECRET_FIELDS) {
    const value = input[field];
    if (value) secret[field] = value;
  }
  return secret;
}
