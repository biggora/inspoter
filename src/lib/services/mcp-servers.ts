import { db } from "@/lib/db";
import {
  Prisma,
  type AssistantAccess,
  type McpServerConnection,
} from "@/generated/prisma/client";
import {
  exposedToolNames,
  normalizeCatalog,
  parseCatalog,
  parseEnabledTools,
  withNameConflicts,
  type CatalogEntry,
  type EnabledTool,
  type EnabledToolAccess,
} from "@/lib/agents/integrations/mcp/naming";
import {
  decrypt,
  encrypt,
  isEncryptionConfigured,
  maskSecret,
} from "@/lib/crypto/credentials";
import { openMcpClient, type McpTool } from "@/lib/net/mcp-client";
import { McpError, type McpErrorCode } from "@/lib/net/mcp-fetch";
import { EncryptionNotConfiguredError } from "@/lib/services/credentials";
import { isTokenOnlySecret } from "@/lib/services/webhookTokens";
import type {
  CreateMcpServerInput,
  UpdateMcpServerInput,
} from "@/lib/validation/mcp-servers";

// Workspace-scoped external MCP servers (slice B1): the saved address and token
// of a Streamable HTTP endpoint, the tool catalog it last listed and the
// operator's allowlist of tools agents may call. The sole Prisma caller for the
// McpServerConnection model. The token is AES-256-GCM encrypted like every
// other credential and leaves this module only through getResolved(); every
// summary carries a masked hint instead. Descriptions and schemas in the
// catalog are text from a third party, kept only to be shown to the operator
// and, once approved, to the model.
//
// Authorization is kept out of the functions below (they take only workspaceId,
// matching the API route's already-verified workspace context).

export class McpServerNotFoundError extends Error {
  readonly code = "MCP_SERVER_NOT_FOUND" as const;
  constructor() {
    super("MCP server does not exist in this workspace.");
    this.name = "McpServerNotFoundError";
  }
}

export class McpPrefixConflictError extends Error {
  readonly code = "MCP_PREFIX_CONFLICT" as const;
  constructor() {
    super("Another MCP server in this workspace already uses this prefix.");
    this.name = "McpPrefixConflictError";
  }
}

/** The address moved to another origin without a new token in the request. */
export class McpTokenRequiredError extends Error {
  readonly code = "MCP_TOKEN_REQUIRED" as const;
  constructor() {
    super("Moving a server to another host requires entering its token again.");
    this.name = "McpTokenRequiredError";
  }
}

/**
 * The secret is the live token of an Inspoter API token that holds agents:*.
 * Stored on an external server it would let an in-app agent call this
 * Inspoter's own configuration tools through the loopback (AC-AGT-015).
 */
export class McpTokenIsInspoterTokenError extends Error {
  readonly code = "MCP_TOKEN_IS_INSPOTER_TOKEN" as const;
  constructor() {
    super(
      "This token is an Inspoter API token with assistant configuration permissions and cannot be saved as an MCP server secret.",
    );
    this.name = "McpTokenIsInspoterTokenError";
  }
}

/** An allowlist entry names a tool the catalog does not offer (or one that cannot be enabled). */
export class McpToolUnknownError extends Error {
  readonly code = "MCP_TOOL_UNKNOWN" as const;
  readonly unknownTools: string[];
  constructor(unknownTools: string[]) {
    super("A selected tool is not in this server's tool list.");
    this.name = "McpToolUnknownError";
    this.unknownTools = unknownTools;
  }
}

/** The tool differs from what the operator saw: review it again. */
export class McpToolChangedError extends Error {
  readonly code = "MCP_TOOL_CHANGED" as const;
  readonly changedTools: string[];
  constructor(changedTools: string[]) {
    super(
      "A selected tool changed since it was listed. Refresh and review it.",
    );
    this.name = "McpToolChangedError";
    this.changedTools = changedTools;
  }
}

/** The stored token cannot be decrypted (the key changed or the row is damaged). */
export class McpCredentialsUnavailableError extends Error {
  readonly code = "MCP_CREDENTIALS_UNAVAILABLE" as const;
  constructor() {
    super("The stored token of this MCP server cannot be read.");
    this.name = "McpCredentialsUnavailableError";
  }
}

export interface McpServerSummary {
  id: string;
  label: string;
  prefix: string;
  url: string;
  /** Custom auth header; null means `Authorization: Bearer`. Not a secret. */
  headerName: string | null;
  /** "****abcd" of the token. */
  maskedHint: string;
  allowInsecureTls: boolean;
  /** Gate 2 of FR-AGT-004: how far in-app agents may use this server. */
  agentAccess: AssistantAccess;
  isValid: boolean | null;
  lastCheckedAt: Date | null;
  /** Stable McpErrorCode of the last failed refresh, else null. */
  lastError: string | null;
  toolsRefreshedAt: Date | null;
  toolCount: number;
  /** Allowlist entries a model may call now. */
  enabledCount: number;
  /** Allowlist entries switched off because the server's tool changed. */
  changedCount: number;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * What an API token may read of a server (AC-AGT-016): no address, header
 * name, secret or hint, and no schema or hash of a tool. Spelt out key by key,
 * so a column added to the model never reaches a token by default.
 */
export interface McpServerView {
  id: string;
  label: string;
  prefix: string;
  agentAccess: AssistantAccess;
  isValid: boolean | null;
  lastCheckedAt: Date | null;
  lastError: string | null;
  toolsRefreshedAt: Date | null;
  toolCount: number;
  enabledCount: number;
  changedCount: number;
}

export interface McpServerDetailView extends McpServerView {
  /** Descriptions are text from the external server: untrusted. */
  tools: {
    name: string;
    exposedName: string;
    description: string;
    enabled: { access: EnabledToolAccess; state: EnabledTool["state"] } | null;
  }[];
}

export interface McpToolDetail extends CatalogEntry {
  /** The name the model sees: `<prefix>__<name>`, see exposedToolNames. */
  exposedName: string;
  /** Null when the operator has not enabled the tool. */
  enabled: { access: EnabledToolAccess; state: EnabledTool["state"] } | null;
}

/**
 * An allowlist entry whose tool is gone from the catalog. It cannot be called
 * and is dropped the next time the allowlist is saved.
 */
export interface McpMissingTool {
  name: string;
  missing: true;
  access: EnabledToolAccess;
  state: "CHANGED";
}

export interface McpServerDetail extends McpServerSummary {
  /** The catalog, in the order the server listed it. */
  tools: McpToolDetail[];
  /** Allowlist entries not in `tools` any more. */
  missingTools: McpMissingTool[];
}

export type McpRefreshResult =
  { ok: true; server: McpServerDetail } | { ok: false; code: McpErrorCode };

export interface McpServerOption {
  id: string;
  label: string;
  prefix: string;
  agentAccess: AssistantAccess;
}

export interface ResolvedMcpTool {
  name: string;
  exposedName: string;
  access: EnabledToolAccess;
  description: string;
  inputSchema: Record<string, unknown>;
  schemaHash: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
}

/** A server with its token decrypted, for the runtime (slice B2). */
export interface ResolvedMcpServer {
  id: string;
  workspaceId: string;
  label: string;
  prefix: string;
  url: string;
  headerName: string | null;
  token: string;
  allowInsecureTls: boolean;
  agentAccess: AssistantAccess;
  /** Changes with every edit, so a cached session can tell it is stale. */
  revision: number;
  /** Only ACTIVE allowlist entries whose catalog hash still matches. */
  tools: ResolvedMcpTool[];
}

function sealToken(token: string) {
  if (!isEncryptionConfigured()) throw new EncryptionNotConfiguredError();
  return encrypt({ type: "MCP_SERVER", token });
}

function readToken(row: McpServerConnection): string {
  if (!isEncryptionConfigured()) throw new McpCredentialsUnavailableError();
  try {
    const data = decrypt({
      encryptedData: row.encryptedData,
      iv: row.iv,
      authTag: row.authTag,
    });
    if (data.type !== "MCP_SERVER") throw new McpCredentialsUnavailableError();
    return data.token;
  } catch {
    throw new McpCredentialsUnavailableError();
  }
}

function toSummary(row: McpServerConnection): McpServerSummary {
  const enabled = parseEnabledTools(row.enabledTools);
  return {
    id: row.id,
    label: row.label,
    prefix: row.prefix,
    url: row.url,
    headerName: row.headerName,
    maskedHint: row.maskedHint,
    allowInsecureTls: row.allowInsecureTls,
    agentAccess: row.agentAccess,
    isValid: row.isValid,
    lastCheckedAt: row.lastCheckedAt,
    lastError: row.lastError,
    toolsRefreshedAt: row.toolsRefreshedAt,
    toolCount: parseCatalog(row.toolCatalog).length,
    enabledCount: enabled.filter((tool) => tool.state === "ACTIVE").length,
    changedCount: enabled.filter((tool) => tool.state === "CHANGED").length,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

// The stored catalog as the rest of the service sees it: a tool whose exposed
// name another tool shares is not enableable (NAME_CONFLICT).
function catalogOf(row: McpServerConnection): CatalogEntry[] {
  return withNameConflicts(row.prefix, parseCatalog(row.toolCatalog));
}

function toDetail(row: McpServerConnection): McpServerDetail {
  const catalog = catalogOf(row);
  const enabled = new Map(
    parseEnabledTools(row.enabledTools).map((tool) => [tool.name, tool]),
  );
  const exposed = exposedToolNames(
    row.prefix,
    catalog.map((entry) => entry.name),
  );
  const inCatalog = new Set(catalog.map((entry) => entry.name));
  return {
    ...toSummary(row),
    tools: catalog.map((entry) => {
      const tool = enabled.get(entry.name);
      return {
        ...entry,
        exposedName: exposed.get(entry.name)!,
        enabled: tool ? { access: tool.access, state: tool.state } : null,
      };
    }),
    missingTools: [...enabled.values()]
      .filter((tool) => !inCatalog.has(tool.name))
      .map((tool) => ({
        name: tool.name,
        missing: true as const,
        access: tool.access,
        state: "CHANGED" as const,
      })),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

async function findRow(
  workspaceId: string,
  id: string,
): Promise<McpServerConnection> {
  const row = await db.mcpServerConnection.findFirst({
    where: { id, workspaceId },
  });
  if (!row) throw new McpServerNotFoundError();
  return row;
}

export async function list(workspaceId: string): Promise<McpServerSummary[]> {
  const rows = await db.mcpServerConnection.findMany({
    where: { workspaceId },
    orderBy: [{ label: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(toSummary);
}

/** id / label / prefix / access only — the option list of the agent picker. */
export async function listOptions(
  workspaceId: string,
): Promise<McpServerOption[]> {
  return db.mcpServerConnection.findMany({
    where: { workspaceId },
    orderBy: [{ label: "asc" }, { createdAt: "asc" }],
    select: { id: true, label: true, prefix: true, agentAccess: true },
  });
}

const TOKEN_VIEW_SELECT = {
  id: true,
  label: true,
  prefix: true,
  agentAccess: true,
  isValid: true,
  lastCheckedAt: true,
  lastError: true,
  toolsRefreshedAt: true,
  toolCatalog: true,
  enabledTools: true,
} satisfies Prisma.McpServerConnectionSelect;

type TokenViewRow = Prisma.McpServerConnectionGetPayload<{
  select: typeof TOKEN_VIEW_SELECT;
}>;

function toTokenView(row: TokenViewRow): McpServerView {
  const enabled = parseEnabledTools(row.enabledTools);
  return {
    id: row.id,
    label: row.label,
    prefix: row.prefix,
    agentAccess: row.agentAccess,
    isValid: row.isValid,
    lastCheckedAt: row.lastCheckedAt,
    lastError: row.lastError,
    toolsRefreshedAt: row.toolsRefreshedAt,
    toolCount: parseCatalog(row.toolCatalog).length,
    enabledCount: enabled.filter((tool) => tool.state === "ACTIVE").length,
    changedCount: enabled.filter((tool) => tool.state === "CHANGED").length,
  };
}

/** Select-only: the encrypted token and the address are never read. */
export async function listTokenViews(
  workspaceId: string,
): Promise<McpServerView[]> {
  const rows = await db.mcpServerConnection.findMany({
    where: { workspaceId },
    orderBy: [{ label: "asc" }, { createdAt: "asc" }],
    select: TOKEN_VIEW_SELECT,
  });
  return rows.map(toTokenView);
}

export async function getTokenView(
  workspaceId: string,
  id: string,
): Promise<McpServerDetailView> {
  const row = await db.mcpServerConnection.findFirst({
    where: { id, workspaceId },
    select: TOKEN_VIEW_SELECT,
  });
  if (!row) throw new McpServerNotFoundError();
  const catalog = withNameConflicts(row.prefix, parseCatalog(row.toolCatalog));
  const enabled = new Map(
    parseEnabledTools(row.enabledTools).map((tool) => [tool.name, tool]),
  );
  const exposed = exposedToolNames(
    row.prefix,
    catalog.map((entry) => entry.name),
  );
  return {
    ...toTokenView(row),
    tools: catalog.map((entry) => {
      const tool = enabled.get(entry.name);
      return {
        name: entry.name,
        exposedName: exposed.get(entry.name)!,
        description: entry.description,
        enabled: tool ? { access: tool.access, state: tool.state } : null,
      };
    }),
  };
}

export async function get(
  workspaceId: string,
  id: string,
): Promise<McpServerDetail> {
  return toDetail(await findRow(workspaceId, id));
}

export async function create(
  workspaceId: string,
  input: CreateMcpServerInput,
): Promise<McpServerSummary> {
  if (await isTokenOnlySecret(input.token)) {
    throw new McpTokenIsInspoterTokenError();
  }
  const sealed = sealToken(input.token);
  try {
    const row = await db.mcpServerConnection.create({
      data: {
        workspaceId,
        label: input.label,
        prefix: input.prefix,
        url: input.url,
        headerName: input.headerName || null,
        encryptedData: sealed.encryptedData,
        iv: sealed.iv,
        authTag: sealed.authTag,
        maskedHint: maskSecret(input.token),
        allowInsecureTls: input.allowInsecureTls,
        agentAccess: input.agentAccess ?? "NONE",
      },
    });
    return toSummary(row);
  } catch (error) {
    if (isUniqueViolation(error)) throw new McpPrefixConflictError();
    throw error;
  }
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export async function update(
  workspaceId: string,
  id: string,
  input: UpdateMcpServerInput,
): Promise<McpServerSummary> {
  const existing = await findRow(workspaceId, id);
  // Only a newly supplied secret is checked here. The stored one is checked
  // before every run (snapshotMcpServers), which also covers rows a restore
  // inserted directly and permissions granted after the save.
  if (input.token !== undefined && (await isTokenOnlySecret(input.token))) {
    throw new McpTokenIsInspoterTokenError();
  }

  const urlChanged = input.url !== undefined && input.url !== existing.url;
  // The saved token belongs to the old host. Pointing it at another one would
  // let any member read it off a server of their own, so a new token has to
  // come in the same request.
  if (
    urlChanged &&
    input.token === undefined &&
    originOf(input.url!) !== originOf(existing.url)
  ) {
    throw new McpTokenRequiredError();
  }

  const nextHeader =
    input.headerName === undefined ? undefined : input.headerName || null;
  const headerChanged =
    nextHeader !== undefined && nextHeader !== existing.headerName;
  const tlsChanged =
    input.allowInsecureTls !== undefined &&
    input.allowInsecureTls !== existing.allowInsecureTls;
  const sealed = input.token !== undefined ? sealToken(input.token) : null;

  try {
    // The origin rule above was decided on `existing`: write only if nothing
    // else moved the row since.
    const { count } = await db.mcpServerConnection.updateMany({
      where: { id, workspaceId, updatedAt: existing.updatedAt },
      data: {
        ...(input.label !== undefined ? { label: input.label } : {}),
        ...(input.prefix !== undefined ? { prefix: input.prefix } : {}),
        ...(input.url !== undefined ? { url: input.url } : {}),
        ...(nextHeader !== undefined ? { headerName: nextHeader } : {}),
        ...(input.allowInsecureTls !== undefined
          ? { allowInsecureTls: input.allowInsecureTls }
          : {}),
        ...(input.agentAccess !== undefined
          ? { agentAccess: input.agentAccess }
          : {}),
        ...(sealed && input.token !== undefined
          ? {
              encryptedData: sealed.encryptedData,
              iv: sealed.iv,
              authTag: sealed.authTag,
              maskedHint: maskSecret(input.token),
            }
          : {}),
        // What was checked no longer exists: the credentials or the transport
        // moved. The catalog and the allowlist still describe the same server.
        ...(urlChanged || headerChanged || tlsChanged || sealed
          ? { isValid: null, lastCheckedAt: null, lastError: null }
          : {}),
        // The allowlist was approved for a different server: start over.
        ...(urlChanged
          ? {
              toolCatalog: [],
              enabledTools: [],
              toolsRefreshedAt: null,
            }
          : {}),
      },
    });
    if (count === 0) throw new McpToolChangedError([]);
    return toSummary(await findRow(workspaceId, id));
  } catch (error) {
    if (isUniqueViolation(error)) throw new McpPrefixConflictError();
    throw error;
  }
}

export async function remove(workspaceId: string, id: string): Promise<void> {
  const { count } = await db.mcpServerConnection.deleteMany({
    where: { id, workspaceId },
  });
  if (count === 0) throw new McpServerNotFoundError();
}

/**
 * Allowlist after a fresh catalog: an ACTIVE entry stays so only when the tool
 * is still offered, can still be enabled and has the hash the operator
 * approved. Anything else is CHANGED, and a CHANGED entry never returns to
 * ACTIVE here — not even if the old hash comes back. Only setEnabledTools,
 * with the hash the operator has just seen, re-approves a tool.
 */
function reevaluate(
  enabled: readonly EnabledTool[],
  catalog: readonly CatalogEntry[],
): EnabledTool[] {
  const byName = new Map(catalog.map((entry) => [entry.name, entry]));
  return enabled.map((tool) => {
    const entry = byName.get(tool.name);
    const intact =
      tool.state === "ACTIVE" &&
      entry !== undefined &&
      entry.enableable &&
      entry.schemaHash === tool.schemaHash;
    return intact ? tool : { ...tool, state: "CHANGED" };
  });
}

const REFRESH_WRITE_ATTEMPTS = 3;

/**
 * "Check / refresh tools": connects, lists the tools and stores them. A failure
 * is a result, not an exception: only the status columns change, the catalog
 * and the allowlist stay as they were. Only a missing server (or an unreadable
 * token) throws.
 */
export async function refresh(
  workspaceId: string,
  id: string,
): Promise<McpRefreshResult> {
  const row = await findRow(workspaceId, id);
  const token = readToken(row);

  let tools: McpTool[];
  try {
    const client = await openMcpClient({
      url: row.url,
      token,
      headerName: row.headerName ?? undefined,
      allowInsecureTls: row.allowInsecureTls,
    });
    try {
      tools = await client.listTools();
    } finally {
      await client.close();
    }
  } catch (error) {
    if (!(error instanceof McpError)) throw error;
    // The result belongs to the address, token and transport it was fetched with.
    await db.mcpServerConnection.updateMany({
      where: {
        id,
        workspaceId,
        url: row.url,
        iv: row.iv,
        headerName: row.headerName,
        allowInsecureTls: row.allowInsecureTls,
      },
      data: {
        isValid: false,
        lastCheckedAt: new Date(),
        lastError: error.code,
      },
    });
    return { ok: false, code: error.code };
  }

  const catalog = normalizeCatalog(tools);
  for (let attempt = 0; attempt < REFRESH_WRITE_ATTEMPTS; attempt += 1) {
    // The allowlist may have been saved while the server was answering.
    const current = await findRow(workspaceId, id);
    if (
      current.url !== row.url ||
      current.iv !== row.iv ||
      current.headerName !== row.headerName ||
      current.allowInsecureTls !== row.allowInsecureTls
    ) {
      return { ok: false, code: "MCP_ABORTED" };
    }
    const now = new Date();
    const { count } = await db.mcpServerConnection.updateMany({
      where: { id, workspaceId, updatedAt: current.updatedAt },
      data: {
        toolCatalog: catalog as unknown as Prisma.InputJsonValue,
        enabledTools: reevaluate(
          parseEnabledTools(current.enabledTools),
          withNameConflicts(current.prefix, catalog),
        ) as unknown as Prisma.InputJsonValue,
        toolsRefreshedAt: now,
        isValid: true,
        lastCheckedAt: now,
        lastError: null,
      },
    });
    if (count === 1) return { ok: true, server: await get(workspaceId, id) };
  }
  return { ok: false, code: "MCP_ABORTED" };
}

/**
 * Replaces the allowlist. Each entry must name an enableable catalog tool and
 * carry the schemaHash the catalog holds now — the one the operator was shown —
 * so a tool that changed between the page load and the save is refused, not
 * approved blind.
 */
export async function setEnabledTools(
  workspaceId: string,
  id: string,
  tools: readonly {
    name: string;
    access: EnabledToolAccess;
    schemaHash: string;
  }[],
): Promise<McpServerDetail> {
  const row = await findRow(workspaceId, id);
  const catalog = new Map(catalogOf(row).map((entry) => [entry.name, entry]));

  const unknown = tools
    .filter((tool) => !catalog.get(tool.name)?.enableable)
    .map((tool) => tool.name);
  if (unknown.length > 0) throw new McpToolUnknownError(unknown);
  const changed = tools
    .filter((tool) => catalog.get(tool.name)!.schemaHash !== tool.schemaHash)
    .map((tool) => tool.name);
  if (changed.length > 0) throw new McpToolChangedError(changed);

  const allowlist: EnabledTool[] = tools.map((tool) => ({
    name: tool.name,
    access: tool.access,
    schemaHash: tool.schemaHash,
    state: "ACTIVE",
  }));
  // A refresh that landed after the read above has replaced the catalog these
  // hashes were checked against.
  const { count } = await db.mcpServerConnection.updateMany({
    where: { id, workspaceId, updatedAt: row.updatedAt },
    data: { enabledTools: allowlist as unknown as Prisma.InputJsonValue },
  });
  if (count === 0) throw new McpToolChangedError([]);
  return get(workspaceId, id);
}

/**
 * The server with its token decrypted and the tools an agent may call (slice
 * B2): ACTIVE allowlist entries whose catalog entry is still enableable and
 * has the approved hash. Null when it does not exist in this workspace.
 */
export async function getResolved(
  workspaceId: string,
  id: string,
  client: Prisma.TransactionClient | typeof db = db,
): Promise<ResolvedMcpServer | null> {
  const row = await client.mcpServerConnection.findFirst({
    where: { id, workspaceId },
  });
  if (!row) return null;
  const catalog = catalogOf(row);
  const byName = new Map(catalog.map((entry) => [entry.name, entry]));
  const exposed = exposedToolNames(
    row.prefix,
    catalog.map((entry) => entry.name),
  );
  const tools: ResolvedMcpTool[] = [];
  const taken = new Set<string>();
  for (const allowed of parseEnabledTools(row.enabledTools)) {
    const entry = byName.get(allowed.name);
    if (
      allowed.state !== "ACTIVE" ||
      !entry ||
      !entry.enableable ||
      !entry.inputSchema ||
      entry.schemaHash !== allowed.schemaHash
    ) {
      continue;
    }
    // Never two tools under one name, whatever the catalog says.
    const exposedName = exposed.get(entry.name)!;
    if (taken.has(exposedName)) continue;
    taken.add(exposedName);
    tools.push({
      name: entry.name,
      exposedName,
      access: allowed.access,
      description: entry.description,
      inputSchema: entry.inputSchema,
      schemaHash: entry.schemaHash,
      ...(entry.readOnlyHint !== undefined
        ? { readOnlyHint: entry.readOnlyHint }
        : {}),
      ...(entry.destructiveHint !== undefined
        ? { destructiveHint: entry.destructiveHint }
        : {}),
    });
  }
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    label: row.label,
    prefix: row.prefix,
    url: row.url,
    headerName: row.headerName,
    token: readToken(row),
    allowInsecureTls: row.allowInsecureTls,
    agentAccess: row.agentAccess,
    revision: row.updatedAt.getTime(),
    tools,
  };
}
