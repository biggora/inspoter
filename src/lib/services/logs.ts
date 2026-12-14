import { db } from "@/lib/db";
import { env } from "@/lib/config/env";
import { Prisma, type LogEntry } from "@/generated/prisma/client";
import { emitWebhookEvent } from "@/lib/services/webhook-events";

// Logs service (FR-LOG-001/002). Keyset (cursor) pagination on
// (timestamp, id) — architecture.md §2.4, AC-LOG-003/004. First and
// simplest webhook-ingest consumer (architecture.md §5, Slice 4).

export interface CreateLogInput {
  level: string;
  source: string;
  message: string;
  timestamp?: string;
}

export interface ListLogsParams {
  cursor?: string;
  pageSize?: number;
  level?: string;
  source?: string;
  query?: string;
  sort?: "asc" | "desc";
}

export interface ListLogsResult {
  items: LogEntry[];
  nextCursor: string | null;
}

interface Cursor {
  w: string;
  t: string;
  id: string;
}

function encodeCursor(
  workspaceId: string,
  entry: Pick<LogEntry, "timestamp" | "id">,
): string {
  const cursor: Cursor = {
    w: workspaceId,
    t: entry.timestamp.toISOString(),
    id: entry.id,
  };
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

function decodeCursor(cursor: string): Cursor | null {
  try {
    const parsed = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf-8"),
    ) as Partial<Cursor>;
    if (
      typeof parsed.w === "string" &&
      typeof parsed.t === "string" &&
      typeof parsed.id === "string"
    ) {
      return { w: parsed.w, t: parsed.t, id: parsed.id };
    }
    return null;
  } catch {
    return null;
  }
}

// Fire-and-forget internal error logger — mirrors recordActivity()
// (src/lib/services/activity.ts): a logging failure must never block or
// roll back the domain action that triggered it. Intentionally skips
// emitWebhookEvent to avoid feedback loops when the webhook delivery
// pipeline itself fails.
export function logError(
  workspaceId: string,
  source: string,
  message: string,
  details?: string | null,
): void {
  writeInternalEntry("error", workspaceId, source, message, details);
}

// Same fire-and-forget contract as logError, for the other half of a
// recovery pair: provider-health.ts logs the failure once when a provider
// goes down and this once when it comes back, so an operator reading Logs
// sees the outage close rather than just trail off.
export function logInfo(
  workspaceId: string,
  source: string,
  message: string,
  details?: string | null,
): void {
  writeInternalEntry("info", workspaceId, source, message, details);
}

// Same fire-and-forget contract, for a refusal worth an operator's eye that is
// not a failure: a token write the delegation ceiling turned away, a server
// dropped from a run's snapshot.
export function logWarn(
  workspaceId: string,
  source: string,
  message: string,
  details?: string | null,
): void {
  writeInternalEntry("warn", workspaceId, source, message, details);
}

function writeInternalEntry(
  level: "error" | "warn" | "info",
  workspaceId: string,
  source: string,
  message: string,
  details?: string | null,
): void {
  void (async () => {
    try {
      await db.logEntry.create({
        data: { workspaceId, level, source, message, details },
      });
    } catch (err) {
      console.error("[logs] failed to persist internal log entry:", err);
    }
  })();
}

export async function create(
  workspaceId: string,
  input: CreateLogInput,
): Promise<{ id: string }> {
  const entry = await db.logEntry.create({
    data: {
      workspaceId,
      level: input.level,
      source: input.source,
      message: input.message,
      ...(input.timestamp ? { timestamp: new Date(input.timestamp) } : {}),
    },
  });
  await emitWebhookEvent(workspaceId, "LOG_CREATED", {
    logId: entry.id,
    level: input.level,
    source: input.source,
    message: input.message,
  });
  return { id: entry.id };
}

export async function list(
  workspaceId: string,
  params: ListLogsParams,
): Promise<ListLogsResult> {
  const pageSize = params.pageSize ?? env.LIST_PAGE_SIZE;
  const sort = params.sort ?? "desc";

  const where: Prisma.LogEntryWhereInput = { workspaceId };
  if (params.level) where.level = params.level;
  if (params.source) where.source = params.source;
  if (params.query) {
    where.message = { contains: params.query, mode: "insensitive" };
  }

  const decoded = params.cursor ? decodeCursor(params.cursor) : null;
  const cursor = decoded && decoded.w === workspaceId ? decoded : null;
  if (cursor) {
    const cursorDate = new Date(cursor.t);
    where.OR =
      sort === "desc"
        ? [
            { timestamp: { lt: cursorDate } },
            { timestamp: cursorDate, id: { lt: cursor.id } },
          ]
        : [
            { timestamp: { gt: cursorDate } },
            { timestamp: cursorDate, id: { gt: cursor.id } },
          ];
  }

  const rows = await db.logEntry.findMany({
    where,
    orderBy: [{ timestamp: sort }, { id: sort }],
    take: pageSize + 1,
  });

  const hasMore = rows.length > pageSize;
  const items = hasMore ? rows.slice(0, pageSize) : rows;
  const nextCursor = hasMore
    ? encodeCursor(workspaceId, items[items.length - 1])
    : null;

  return { items, nextCursor };
}
