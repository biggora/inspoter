import { createHash } from "node:crypto";
import { z } from "zod";

// Pure rules for the tools of an external MCP server (slice B1): the name a
// model sees, the hash that pins what the operator approved, and the stored
// shape of the tool catalog. Server-only (node:crypto): a client component
// may `import type` from here, never import values.

/** What the operator types as the server's short name; part of every tool name. */
export const MCP_PREFIX_REGEX = /^[a-z][a-z0-9]{1,11}$/;

/** The longest tool name providers accept. */
const MAX_EXPOSED_NAME = 64;
const MAX_TOOL_NAME = 128;
const MAX_DESCRIPTION = 1000;
/** Serialized JSON size above which a schema is not stored at all. */
export const MCP_MAX_SCHEMA_BYTES = 16 * 1024;
const BASE_SUFFIX_HEX = 6;

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function sanitize(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, "_");
}

/**
 * The names the model sees for a server's tools: `<prefix>__<name>`, with
 * characters outside [A-Za-z0-9_-] replaced by `_`. A name that is too long, or
 * whose base another tool shares, gets `_<hex>` (sha256 of the original name)
 * after a truncated base; every member of a clash gets one, so the result does
 * not depend on the order of `names`. Native tool names never contain `__`, so
 * an exposed name cannot collide with one.
 */
export function exposedToolNames(
  prefix: string,
  names: readonly string[],
): Map<string, string> {
  const originals = [...new Set(names)];
  const bases = new Map(
    originals.map((name) => [name, `${prefix}__${sanitize(name)}`]),
  );
  // 0 = no suffix; otherwise the number of hex digits.
  const hexLength = new Map<string, number>(
    originals.map((name) => [
      name,
      bases.get(name)!.length > MAX_EXPOSED_NAME ? BASE_SUFFIX_HEX : 0,
    ]),
  );

  const build = (name: string): string => {
    const length = hexLength.get(name)!;
    const base = bases.get(name)!;
    if (length === 0) return base;
    const suffix = `_${sha256Hex(name).slice(0, length)}`;
    return base.slice(0, MAX_EXPOSED_NAME - suffix.length) + suffix;
  };

  // Suffixing can itself clash (a tool literally named like another's
  // suffixed form); lengthen the suffix of every member until all are unique.
  for (let round = 0; round < 8; round += 1) {
    const groups = new Map<string, string[]>();
    for (const name of originals) {
      const exposed = build(name);
      groups.set(exposed, [...(groups.get(exposed) ?? []), name]);
    }
    const clashes = [...groups.values()].filter((group) => group.length > 1);
    if (clashes.length === 0) break;
    for (const group of clashes) {
      for (const name of group) {
        const length = hexLength.get(name)!;
        hexLength.set(name, length === 0 ? BASE_SUFFIX_HEX : length + 6);
      }
    }
  }
  return new Map(originals.map((name) => [name, build(name)]));
}

/**
 * The catalog with every tool whose exposed name another tool shares marked
 * not enableable (NAME_CONFLICT). exposedToolNames cannot always separate a
 * hostile list (a server can list tools named like each other's suffixed
 * forms), so a clash that survives it must never reach a model. Depends on the
 * prefix, hence applied on read, not stored.
 */
export function withNameConflicts(
  prefix: string,
  catalog: readonly CatalogEntry[],
): CatalogEntry[] {
  const exposed = exposedToolNames(
    prefix,
    catalog.map((entry) => entry.name),
  );
  const counts = new Map<string, number>();
  for (const name of exposed.values()) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return catalog.map((entry) =>
    (counts.get(exposed.get(entry.name)!) ?? 0) > 1
      ? { ...entry, enableable: false, reason: "NAME_CONFLICT" as const }
      : entry,
  );
}

// Same canonical form as management/snapshot.ts (sorted keys, undefined
// dropped), with a plain code-unit order so the hash never depends on locale.
export function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => [key, canonicalValue(entry)]),
  );
}

/**
 * Pins what a server said about a tool. Computed over the raw, untruncated
 * values, so a change hidden past a display cap still changes the hash.
 */
export function toolSchemaHash(tool: {
  name: string;
  description?: string | undefined;
  inputSchema?: unknown;
}): string {
  return sha256Hex(
    JSON.stringify(
      canonicalValue({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      }),
    ),
  );
}

export const CATALOG_REASONS = [
  "SCHEMA_TOO_LARGE",
  "INVALID_NAME",
  "INVALID_SCHEMA",
  "NAME_CONFLICT",
] as const;
export type CatalogReason = (typeof CATALOG_REASONS)[number];

const catalogEntrySchema = z.object({
  name: z.string(),
  description: z.string(),
  inputSchema: z.record(z.string(), z.unknown()).nullable(),
  readOnlyHint: z.boolean().optional(),
  destructiveHint: z.boolean().optional(),
  schemaHash: z.string(),
  enableable: z.boolean(),
  reason: z.enum(CATALOG_REASONS).optional(),
});

/** One tool as stored in McpServerConnection.toolCatalog. */
export type CatalogEntry = z.infer<typeof catalogEntrySchema>;

const catalogSchema = z.array(catalogEntrySchema);

/** Stored catalog, or [] when it does not parse (fail closed). */
export function parseCatalog(value: unknown): CatalogEntry[] {
  const parsed = catalogSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

export const ENABLED_TOOL_ACCESS = ["READ", "WRITE"] as const;
export type EnabledToolAccess = (typeof ENABLED_TOOL_ACCESS)[number];

const enabledToolSchema = z.object({
  name: z.string(),
  access: z.enum(ENABLED_TOOL_ACCESS),
  /** The hash the operator approved. */
  schemaHash: z.string(),
  /** CHANGED: the server's tool differs from what was approved; not callable. */
  state: z.enum(["ACTIVE", "CHANGED"]),
});

/** One entry of McpServerConnection.enabledTools. */
export type EnabledTool = z.infer<typeof enabledToolSchema>;

const enabledToolsSchema = z.array(enabledToolSchema);

/** Stored allowlist, or [] when it does not parse (fail closed). */
export function parseEnabledTools(value: unknown): EnabledTool[] {
  const parsed = enabledToolsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

interface RawTool {
  name: string;
  description?: string | undefined;
  inputSchema?: unknown;
  annotations?:
    { readOnlyHint?: unknown; destructiveHint?: unknown } | undefined;
}

// Postgres jsonb refuses U+0000 anywhere, in a string or a key.
function scrubNul<T>(value: T): T {
  if (typeof value === "string") {
    return value.replaceAll("\u0000", "\uFFFD") as T;
  }
  if (Array.isArray(value)) return value.map(scrubNul) as T;
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key.replaceAll("\u0000", "\uFFFD"),
        scrubNul(entry),
      ]),
    ) as T;
  }
  return value;
}

function truncate(text: string, max: number): string {
  const points = Array.from(text);
  return points.length <= max ? text : points.slice(0, max).join("");
}

/**
 * The stored form of a tool the server listed. The hash covers the raw
 * values; the stored description is capped for display, and a schema over
 * 16 KB is dropped (never truncated: a half schema would mislead the model)
 * and the tool cannot be enabled.
 */
export function normalizeCatalogEntry(tool: RawTool): CatalogEntry {
  const schemaHash = toolSchemaHash(tool);
  const rawSchema =
    typeof tool.inputSchema === "object" &&
    tool.inputSchema !== null &&
    !Array.isArray(tool.inputSchema)
      ? (tool.inputSchema as Record<string, unknown>)
      : null;
  const tooLarge =
    rawSchema !== null &&
    Buffer.byteLength(JSON.stringify(rawSchema), "utf8") > MCP_MAX_SCHEMA_BYTES;
  const invalidName =
    tool.name.length === 0 ||
    tool.name.length > MAX_TOOL_NAME ||
    tool.name.includes("\u0000");

  const hints = tool.annotations;
  const reason: CatalogReason | undefined = invalidName
    ? "INVALID_NAME"
    : rawSchema === null
      ? "INVALID_SCHEMA"
      : tooLarge
        ? "SCHEMA_TOO_LARGE"
        : undefined;
  return {
    name: truncate(scrubNul(tool.name), MAX_TOOL_NAME),
    description: truncate(scrubNul(tool.description ?? ""), MAX_DESCRIPTION),
    inputSchema: tooLarge ? null : scrubNul(rawSchema),
    ...(typeof hints?.readOnlyHint === "boolean"
      ? { readOnlyHint: hints.readOnlyHint }
      : {}),
    ...(typeof hints?.destructiveHint === "boolean"
      ? { destructiveHint: hints.destructiveHint }
      : {}),
    schemaHash,
    enableable: reason === undefined,
    ...(reason ? { reason } : {}),
  };
}

/**
 * A catalog from a server's tool list. A repeated raw name keeps its first
 * entry; so does a repeated stored name (two long names cut to the same 128
 * characters), except that a tool that can be enabled is never hidden behind
 * one that cannot.
 */
export function normalizeCatalog(tools: readonly RawTool[]): CatalogEntry[] {
  const seenRaw = new Set<string>();
  const indexByName = new Map<string, number>();
  const entries: CatalogEntry[] = [];
  for (const tool of tools) {
    if (seenRaw.has(tool.name)) continue;
    seenRaw.add(tool.name);
    const entry = normalizeCatalogEntry(tool);
    const at = indexByName.get(entry.name);
    if (at === undefined) {
      indexByName.set(entry.name, entries.length);
      entries.push(entry);
    } else if (!entries[at].enableable && entry.enableable) {
      entries[at] = entry;
    }
  }
  return entries;
}
