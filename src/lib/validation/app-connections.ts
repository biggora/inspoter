import { z } from "zod";
import { APP_META, INTEGRATION_APPS } from "@/lib/dashboards/integrations/meta";
import type { ConnectionSecret } from "@/lib/dashboards/integrations/core/meta";
import type { AppIntegration } from "@/generated/prisma/client";
import { VALIDATION_MESSAGES } from "@/lib/validation/error-map";

// Zod schemas for the app-connections API (/api/app-connections/**) — the single
// source of input validation, mirroring src/lib/validation/credentials.ts.

const LABEL_MAX = 100;
const BASE_URL_MAX = 500;
const SECRET_MAX = 512;

export type SecretField = keyof ConnectionSecret;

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

/**
 * The first secret field the app's auth kind requires and `secret` lacks, or
 * null when it is complete. The same rule validates a create (against the
 * input) and an update (against the merge of the stored secret and the patch).
 */
export function missingSecretField(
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

const SECRET_MESSAGES: Record<SecretField, string> = {
  apiKey: VALIDATION_MESSAGES.appConnection.apiKeyRequired,
  username: VALIDATION_MESSAGES.appConnection.usernameRequired,
  password: VALIDATION_MESSAGES.appConnection.passwordRequired,
};

export function secretFieldMessage(field: SecretField): string {
  return SECRET_MESSAGES[field];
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
    allowInsecureTls: z.boolean().default(false),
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
  });

// An update never changes the app, and a secret field left out keeps the stored
// value: renaming a connection or moving its address must not mean re-entering
// the API key. An empty string clears the field (allowed only where the app
// can run without it — checked by the service against the merged secret).
export const updateAppConnectionSchema = z.object({
  label: labelField.optional(),
  baseUrl: baseUrlField.optional(),
  publicUrl: publicUrlField.optional(),
  apiKey: secretText.optional(),
  username: secretText.optional(),
  password: secretText.optional(),
  allowInsecureTls: z.boolean().optional(),
});

export type CreateAppConnectionInput = z.infer<
  typeof createAppConnectionSchema
>;
export type UpdateAppConnectionInput = z.infer<
  typeof updateAppConnectionSchema
>;

/** The secret fields of an input, empty strings dropped. */
export function secretOf(input: {
  apiKey?: string;
  username?: string;
  password?: string;
}): ConnectionSecret {
  const secret: ConnectionSecret = {};
  if (input.apiKey) secret.apiKey = input.apiKey;
  if (input.username) secret.username = input.username;
  if (input.password) secret.password = input.password;
  return secret;
}
