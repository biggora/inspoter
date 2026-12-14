import { db } from "@/lib/db";
import type {
  AppConnection,
  AppIntegration,
  AssistantAccess,
} from "@/generated/prisma/client";
import { clampAssistantAccess } from "@/lib/agents/app-access";
import {
  decrypt,
  encrypt,
  isEncryptionConfigured,
  maskSecret,
} from "@/lib/crypto/credentials";
import {
  createConnectionClient,
  invalidateConnection,
  type ResolvedConnection,
} from "@/lib/dashboards/integrations/core/client";
import {
  IntegrationError,
  type IntegrationErrorCode,
} from "@/lib/dashboards/integrations/core/errors";
import type { ConnectionSecret } from "@/lib/dashboards/integrations/core/meta";
import { INTEGRATION_MODULES } from "@/lib/dashboards/integrations/registry";
import { EncryptionNotConfiguredError } from "@/lib/services/credentials";
import {
  missingSecretField,
  proxyConflictField,
  type ProxyField,
  SECRET_FIELDS,
  secretOf,
  type CreateAppConnectionInput,
  type SecretField,
  type UpdateAppConnectionInput,
} from "@/lib/validation/app-connections";

// Workspace-scoped app connections — the saved address and credentials of the
// self-hosted apps (Radarr, qBittorrent, ...) that dashboard widgets read. The
// sole Prisma caller for the AppConnection model. Secrets are AES-256-GCM
// encrypted with the same helpers as provider credentials and never leave this
// module except through getResolved(), which only the widget resolvers and the
// probe call; every list/summary carries a masked hint instead.
//
// Authorization is kept out of the functions below (they take only workspaceId,
// matching the API route's already-verified workspace context): any workspace
// member may manage connections, as with provider credentials.

export class AppConnectionNotFoundError extends Error {
  readonly code = "APP_CONNECTION_NOT_FOUND" as const;
  constructor() {
    super("App connection does not exist in this workspace.");
    this.name = "AppConnectionNotFoundError";
  }
}

/** The merged secret lacks something the app's auth kind requires. */
export class AppConnectionSecretError extends Error {
  readonly code = "APP_CONNECTION_SECRET_REQUIRED" as const;
  readonly field: SecretField | ProxyField;
  readonly reason: "required" | "conflict";
  constructor(
    field: SecretField | ProxyField,
    reason: "required" | "conflict" = "required",
  ) {
    super(
      reason === "conflict"
        ? "This app's own sign-in uses the Authorization header, so it cannot be combined with a proxy credential."
        : `The ${field} is required for this app.`,
    );
    this.name = "AppConnectionSecretError";
    this.field = field;
    this.reason = reason;
  }
}

/** The requested assistant access is above the app's ceiling. */
export class AppConnectionAccessError extends Error {
  readonly code = "APP_CONNECTION_ACCESS_TOO_HIGH" as const;
  constructor() {
    super("This app does not support that level of assistant access.");
    this.name = "AppConnectionAccessError";
  }
}

/** The address moved to another origin without re-entering a stored secret. */
export class AppConnectionSecretReentryError extends Error {
  readonly code = "APP_SECRET_REQUIRED" as const;
  readonly field: SecretField | ProxyField;
  constructor(field: SecretField | ProxyField) {
    super(
      "Moving a connection to another host requires entering its credentials again.",
    );
    this.name = "AppConnectionSecretReentryError";
    this.field = field;
  }
}

/** The row was changed by someone else between the read and the write. */
export class AppConnectionChangedError extends Error {
  readonly code = "APP_CONNECTION_CHANGED" as const;
  constructor() {
    super("The connection was changed by someone else. Reload and try again.");
    this.name = "AppConnectionChangedError";
  }
}

export interface AppConnectionSummary {
  id: string;
  app: AppIntegration;
  label: string;
  baseUrl: string;
  /** Browser-facing address; null when it is the same as `baseUrl`. */
  publicUrl: string | null;
  /** "****abcd" of the API key / password, "" when the app runs without one. */
  maskedHint: string;
  /** Whether a username is stored — the form shows it as a plain field. */
  username: string | null;
  /** The kind of proxy credential stored, if any (the values stay secret). */
  proxyAuth: "basic" | "bearer" | null;
  proxyUsername: string | null;
  allowInsecureTls: boolean;
  /** Gate 2 of FR-AGT-004: how far in-app agents may use this connection. */
  agentAccess: AssistantAccess;
  isValid: boolean | null;
  lastCheckedAt: Date | null;
  /** Stable IntegrationErrorCode of the last failed test, else null. */
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * What an API token may read of a connection (AC-AGT-016): no address, hint,
 * username or proxy detail. Spelt out key by key, like McpServerView.
 */
export interface AppConnectionView {
  id: string;
  app: AppIntegration;
  label: string;
  agentAccess: AssistantAccess;
  isValid: boolean | null;
  lastCheckedAt: Date | null;
  lastError: string | null;
}

export interface AppConnectionTestResult {
  ok: boolean;
  /** Set when the test failed. */
  errorCode: IntegrationErrorCode | null;
  version: string | null;
  /** False when only the address was shown to answer. */
  authVerified: boolean;
  connection: AppConnectionSummary;
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function readSecret(row: AppConnection): ConnectionSecret {
  if (!isEncryptionConfigured()) {
    throw new IntegrationError("CREDENTIALS_UNAVAILABLE");
  }
  try {
    const data = decrypt({
      encryptedData: row.encryptedData,
      iv: row.iv,
      authTag: row.authTag,
    });
    if (data.type !== "APP_CONNECTION") {
      throw new IntegrationError("CREDENTIALS_UNAVAILABLE");
    }
    return secretOf(data);
  } catch (error) {
    if (error instanceof IntegrationError) throw error;
    throw new IntegrationError("CREDENTIALS_UNAVAILABLE");
  }
}

function toSummary(
  row: AppConnection,
  secret: ConnectionSecret | null,
): AppConnectionSummary {
  return {
    id: row.id,
    app: row.app,
    label: row.label,
    baseUrl: row.baseUrl,
    publicUrl: row.publicUrl,
    maskedHint: row.maskedHint,
    username: secret?.username ?? null,
    proxyAuth: secret?.proxyToken
      ? "bearer"
      : secret?.proxyUsername
        ? "basic"
        : null,
    proxyUsername: secret?.proxyUsername ?? null,
    allowInsecureTls: row.allowInsecureTls,
    agentAccess: row.agentAccess,
    isValid: row.isValid,
    lastCheckedAt: row.lastCheckedAt,
    lastError: row.lastError,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

// The username is not a secret and the edit form needs it, so it is read back
// from the blob; if the blob cannot be decrypted the summary still renders.
function summarize(row: AppConnection): AppConnectionSummary {
  let secret: ConnectionSecret | null = null;
  try {
    secret = readSecret(row);
  } catch {
    secret = null;
  }
  return toSummary(row, secret);
}

function maskedHintOf(secret: ConnectionSecret): string {
  const value = secret.apiKey ?? secret.password;
  return value ? maskSecret(value) : "";
}

function assertAccessAllowed(
  app: AppIntegration,
  access: AssistantAccess,
): void {
  if (clampAssistantAccess(app, access) !== access) {
    throw new AppConnectionAccessError();
  }
}

function sealSecret(secret: ConnectionSecret) {
  if (!isEncryptionConfigured()) throw new EncryptionNotConfiguredError();
  return encrypt({ type: "APP_CONNECTION", ...secret });
}

export async function list(
  workspaceId: string,
  app?: AppIntegration,
): Promise<AppConnectionSummary[]> {
  const rows = await db.appConnection.findMany({
    where: { workspaceId, ...(app ? { app } : {}) },
    orderBy: [{ app: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(summarize);
}

/**
 * Select-only: the encrypted blob is never read, so nothing is decrypted (the
 * username is part of it, which is why a token cannot see one).
 */
export async function listTokenViews(
  workspaceId: string,
): Promise<AppConnectionView[]> {
  const rows = await db.appConnection.findMany({
    where: { workspaceId },
    orderBy: [{ app: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      app: true,
      label: true,
      agentAccess: true,
      isValid: true,
      lastCheckedAt: true,
      lastError: true,
    },
  });
  // Mapped key by key as well, so the answer does not depend on the select.
  return rows.map((row) => ({
    id: row.id,
    app: row.app,
    label: row.label,
    agentAccess: row.agentAccess,
    isValid: row.isValid,
    lastCheckedAt: row.lastCheckedAt,
    lastError: row.lastError,
  }));
}

/** id / app / label only — the option list the widget settings form offers. */
export async function listOptions(
  workspaceId: string,
): Promise<{ id: string; app: AppIntegration; label: string }[]> {
  return db.appConnection.findMany({
    where: { workspaceId },
    orderBy: [{ app: "asc" }, { createdAt: "asc" }],
    select: { id: true, app: true, label: true },
  });
}

export async function create(
  workspaceId: string,
  input: CreateAppConnectionInput,
): Promise<AppConnectionSummary> {
  const agentAccess = input.agentAccess ?? "NONE";
  assertAccessAllowed(input.app, agentAccess);
  const secret = secretOf(input);
  const sealed = sealSecret(secret);
  const row = await db.appConnection.create({
    data: {
      workspaceId,
      app: input.app,
      label: input.label,
      baseUrl: input.baseUrl,
      publicUrl: input.publicUrl || null,
      encryptedData: sealed.encryptedData,
      iv: sealed.iv,
      authTag: sealed.authTag,
      maskedHint: maskedHintOf(secret),
      allowInsecureTls: input.allowInsecureTls,
      agentAccess,
    },
  });
  return toSummary(row, secret);
}

export async function update(
  workspaceId: string,
  id: string,
  input: UpdateAppConnectionInput,
): Promise<AppConnectionSummary> {
  const existing = await db.appConnection.findFirst({
    where: { id, workspaceId },
  });
  if (!existing) throw new AppConnectionNotFoundError();
  if (input.agentAccess !== undefined) {
    assertAccessAllowed(existing.app, input.agentAccess);
  }

  // The stored secret belongs to the old host. Pointing it at another origin
  // would let any member read it off a server of their own, so every stored
  // secret value has to come again (or be cleared) in the same request. The
  // dialog always sends baseUrl, so presence alone proves nothing.
  const originChanged =
    input.baseUrl !== undefined &&
    originOf(input.baseUrl) !== originOf(existing.baseUrl);
  if (originChanged) {
    const stored = readSecret(existing);
    for (const field of [
      "apiKey",
      "password",
      "proxyPassword",
      "proxyToken",
    ] as const) {
      if (stored[field] && input[field] === undefined) {
        throw new AppConnectionSecretReentryError(field);
      }
    }
  }

  // A field left out keeps its stored value, an empty string clears it, a
  // non-empty one replaces it.
  const patchesSecret =
    originChanged ||
    input.apiKey !== undefined ||
    input.username !== undefined ||
    input.password !== undefined ||
    input.proxyUsername !== undefined ||
    input.proxyPassword !== undefined ||
    input.proxyToken !== undefined;
  let secret: ConnectionSecret | null = null;
  if (patchesSecret) {
    const current = readSecret(existing);
    secret = { ...current };
    for (const field of SECRET_FIELDS) {
      const value = input[field];
      if (value === undefined) continue;
      if (value === "") delete secret[field];
      else secret[field] = value;
    }
    const missing = missingSecretField(existing.app, secret);
    if (missing) throw new AppConnectionSecretError(missing);
    const clash = proxyConflictField(existing.app, secret);
    if (clash) throw new AppConnectionSecretError(clash, "conflict");
  }

  const sealed = secret ? sealSecret(secret) : null;
  // The origin rule above was decided on `existing`: write only if nothing else
  // moved the row since.
  const { count } = await db.appConnection.updateMany({
    where: { id, workspaceId, updatedAt: existing.updatedAt },
    data: {
      ...(input.label !== undefined ? { label: input.label } : {}),
      ...(input.baseUrl !== undefined ? { baseUrl: input.baseUrl } : {}),
      ...(input.publicUrl !== undefined
        ? { publicUrl: input.publicUrl || null }
        : {}),
      ...(input.allowInsecureTls !== undefined
        ? { allowInsecureTls: input.allowInsecureTls }
        : {}),
      ...(input.agentAccess !== undefined
        ? { agentAccess: input.agentAccess }
        : {}),
      ...(sealed && secret
        ? {
            encryptedData: sealed.encryptedData,
            iv: sealed.iv,
            authTag: sealed.authTag,
            maskedHint: maskedHintOf(secret),
          }
        : {}),
      // What was tested no longer exists: the address or the credentials moved.
      ...(input.baseUrl !== undefined ||
      input.allowInsecureTls !== undefined ||
      sealed
        ? { isValid: null, lastCheckedAt: null, lastError: null }
        : {}),
    },
  });
  if (count === 0) {
    const still = await db.appConnection.findFirst({
      where: { id, workspaceId },
    });
    if (!still) throw new AppConnectionNotFoundError();
    throw new AppConnectionChangedError();
  }
  invalidateConnection(id);
  const row = await db.appConnection.findFirst({ where: { id, workspaceId } });
  if (!row) throw new AppConnectionNotFoundError();
  return summarize(row);
}

export async function remove(workspaceId: string, id: string): Promise<void> {
  const { count } = await db.appConnection.deleteMany({
    where: { id, workspaceId },
  });
  if (count === 0) throw new AppConnectionNotFoundError();
  invalidateConnection(id);
}

/**
 * The connection with its secret decrypted, for the widget resolvers and the
 * probe. Null when it does not exist in this workspace (another workspace's id
 * is indistinguishable from a deleted one). Throws IntegrationError
 * CREDENTIALS_UNAVAILABLE when the stored secret cannot be read.
 */
export async function getResolved(
  workspaceId: string,
  id: string,
): Promise<ResolvedConnection | null> {
  const row = await db.appConnection.findFirst({ where: { id, workspaceId } });
  return row ? toResolved(row) : null;
}

function toResolved(row: AppConnection): ResolvedConnection {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    app: row.app,
    label: row.label,
    baseUrl: row.baseUrl,
    publicUrl: row.publicUrl,
    allowInsecureTls: row.allowInsecureTls,
    revision: row.updatedAt.getTime(),
    secret: readSecret(row),
  };
}

/**
 * Runs the app's probe against a saved connection and records the outcome
 * (isValid, lastCheckedAt, lastError as a stable code). A failed probe is a
 * result, not an exception; only a missing connection throws.
 */
export async function test(
  workspaceId: string,
  id: string,
): Promise<AppConnectionTestResult> {
  const row = await db.appConnection.findFirst({ where: { id, workspaceId } });
  if (!row) throw new AppConnectionNotFoundError();

  let errorCode: IntegrationErrorCode | null = null;
  let version: string | null = null;
  let authVerified = false;
  try {
    const client = createConnectionClient(toResolved(row));
    const result = await INTEGRATION_MODULES[row.app].probe(client);
    version = result.version;
    authVerified = result.authVerified;
  } catch (error) {
    if (!(error instanceof IntegrationError)) throw error;
    errorCode = error.code;
  }

  const updated = await db.appConnection.update({
    where: { id },
    data: {
      isValid: errorCode === null,
      lastCheckedAt: new Date(),
      lastError: errorCode,
    },
  });
  // A fresh test is also the operator saying "try again now": a cached failure
  // or a stale session must not outlive it.
  invalidateConnection(id);
  return {
    ok: errorCode === null,
    errorCode,
    version,
    authVerified,
    connection: summarize(updated),
  };
}
