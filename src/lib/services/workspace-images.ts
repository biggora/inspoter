import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import {
  WORKSPACE_IMAGE_MAX_BYTES,
  detectWorkspaceImageType,
  workspaceImageUrl,
} from "@/lib/images/workspace-image";

// Sole Prisma caller for WorkspaceImage. Rows are referenced from other
// entities by the path /api/images/<id> (today only Bookmark.icon), with no
// foreign key, so pruneOrphanWorkspaceImages decides what is still in use.

export class WorkspaceImageTooLargeError extends Error {
  readonly code = "IMAGE_TOO_LARGE";

  constructor() {
    super("Image exceeds the maximum size.");
    this.name = "WorkspaceImageTooLargeError";
  }
}

export class WorkspaceImageUnsupportedTypeError extends Error {
  readonly code = "IMAGE_UNSUPPORTED_TYPE";

  constructor() {
    super("Only PNG, JPEG and WebP images are supported.");
    this.name = "WorkspaceImageUnsupportedTypeError";
  }
}

export class WorkspaceImageInvalidError extends Error {
  readonly code = "IMAGE_INVALID";

  constructor() {
    super("The image is empty or malformed.");
    this.name = "WorkspaceImageInvalidError";
  }
}

export interface WorkspaceImageRef {
  id: string;
  url: string;
}

// Order matters: size and type are decided from the bytes before anything is
// written. The declared upload type is deliberately not an input — only the
// magic bytes count. Identical bytes in one workspace share a row, enforced by
// the (workspaceId, sha256) unique key; a concurrent duplicate upload loses the
// insert race with P2002 and re-reads the winner.
export async function createWorkspaceImage(
  workspaceId: string,
  input: { bytes: Uint8Array },
): Promise<WorkspaceImageRef> {
  const { bytes } = input;
  if (bytes.byteLength === 0) throw new WorkspaceImageInvalidError();
  if (bytes.byteLength > WORKSPACE_IMAGE_MAX_BYTES) {
    throw new WorkspaceImageTooLargeError();
  }
  const contentType = detectWorkspaceImageType(bytes);
  if (contentType === null) throw new WorkspaceImageUnsupportedTypeError();

  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const where = { workspaceId_sha256: { workspaceId, sha256 } };
  const existing = await db.workspaceImage.findUnique({
    where,
    select: { id: true },
  });
  if (existing) return toRef(existing.id);

  try {
    const created = await db.workspaceImage.create({
      data: {
        workspaceId,
        contentType,
        bytes: Buffer.from(bytes),
        byteSize: bytes.byteLength,
        sha256,
      },
      select: { id: true },
    });
    return toRef(created.id);
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const winner = await db.workspaceImage.findUnique({
        where,
        select: { id: true },
      });
      if (winner) return toRef(winner.id);
    }
    throw error;
  }
}

function toRef(id: string): WorkspaceImageRef {
  return { id, url: workspaceImageUrl(id) };
}

// The stored image URL carries no workspace and ids are globally unique, so the
// owner workspace is found from the image and the operator must be a member of
// it. Membership is a condition of the one query, not a second lookup: an
// unknown id and an image of a workspace the operator does not belong to both
// answer null, so the caller cannot tell them apart.
export async function getWorkspaceImageForOperator(
  operatorId: string,
  id: string,
): Promise<{
  bytes: Uint8Array;
  contentType: string;
  byteSize: number;
} | null> {
  const image = await db.workspaceImage.findFirst({
    where: { id, workspace: { members: { some: { operatorId } } } },
    select: { bytes: true, contentType: true, byteSize: true },
  });
  return image
    ? {
        bytes: new Uint8Array(image.bytes),
        contentType: image.contentType,
        byteSize: image.byteSize,
      }
    : null;
}

// Bounded batch (select ids, then deleteMany), same shape as
// pruneOrphanNoteImages, so a large backlog drains over several ticks. An
// image is in use when any bookmark's icon is exactly its URL. A bookmark
// pointed at an image between the reference check and the delete can lose it;
// the cutoff grace period makes that window negligible.
export async function pruneOrphanWorkspaceImages(
  cutoff: Date,
  batchSize: number,
): Promise<number> {
  const candidates = await db.workspaceImage.findMany({
    where: { createdAt: { lt: cutoff } },
    orderBy: { createdAt: "asc" },
    select: { id: true },
    take: batchSize,
  });
  if (candidates.length === 0) return 0;

  const referenced = await db.bookmark.findMany({
    where: {
      icon: { in: candidates.map((c) => workspaceImageUrl(c.id)) },
    },
    select: { icon: true },
  });
  const inUse = new Set(referenced.map((b) => b.icon));
  const orphanIds = candidates
    .filter((c) => !inUse.has(workspaceImageUrl(c.id)))
    .map((c) => c.id);
  if (orphanIds.length === 0) return 0;

  const result = await db.workspaceImage.deleteMany({
    where: { id: { in: orphanIds } },
  });
  return result.count;
}
