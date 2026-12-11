import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import {
  WORKSPACE_IMAGE_MAX_BYTES,
  isWorkspaceImageUrl,
  workspaceImageUrl,
} from "@/lib/images/workspace-image";
import * as imagesService from "@/lib/services/workspace-images";

let workspaceId: string;
let otherWorkspaceId: string;
// Member of workspaceId only.
let memberId: string;

async function makeWorkspace(slugPrefix: string): Promise<string> {
  const workspace = await db.workspace.create({
    data: {
      name: "Workspace images test workspace",
      slug: `${slugPrefix}-${randomUUID()}`,
      updatedAt: new Date(),
    },
  });
  return workspace.id;
}

// Only the leading magic bytes matter to the service; the tail makes each
// fixture distinct so sha256 dedupe does not collapse unrelated cases.
function image(
  header: number[],
  tag: string = randomUUID(),
  padding?: number,
): Uint8Array {
  const tail = Buffer.from(tag);
  const out = new Uint8Array(padding ?? header.length + tail.length);
  out.set(header, 0);
  if (padding === undefined) out.set(tail, header.length);
  return out;
}

const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_HEADER = [0xff, 0xd8, 0xff, 0xe0];
const WEBP_HEADER = [
  ...Buffer.from("RIFF"),
  0x10,
  0x00,
  0x00,
  0x00,
  ...Buffer.from("WEBP"),
];

const png = (tag?: string) => image(PNG_HEADER, tag);

async function imageCount(id = workspaceId): Promise<number> {
  return db.workspaceImage.count({ where: { workspaceId: id } });
}

beforeAll(async () => {
  workspaceId = await makeWorkspace("workspace-images");
  otherWorkspaceId = await makeWorkspace("workspace-images-other");
  const member = await db.operator.create({
    data: { username: `workspace-images-member-${randomUUID()}` },
  });
  memberId = member.id;
  await db.workspaceMember.create({
    data: { workspaceId, operatorId: memberId, role: "OWNER" },
  });
});

afterAll(async () => {
  for (const id of [workspaceId, otherWorkspaceId]) {
    if (id) await db.workspace.delete({ where: { id } }).catch(() => {});
  }
  if (memberId) {
    await db.operator.delete({ where: { id: memberId } }).catch(() => {});
  }
});

beforeEach(async () => {
  await db.bookmark.deleteMany({
    where: { workspaceId: { in: [workspaceId, otherWorkspaceId] } },
  });
  await db.category.deleteMany({
    where: { workspaceId: { in: [workspaceId, otherWorkspaceId] } },
  });
  await db.workspaceImage.deleteMany({
    where: { workspaceId: { in: [workspaceId, otherWorkspaceId] } },
  });
});

describe("createWorkspaceImage: accepted types", () => {
  it.each([
    ["image/png", PNG_HEADER],
    ["image/jpeg", JPEG_HEADER],
    ["image/webp", WEBP_HEADER],
  ])("stores a %s image and returns its id and url", async (type, h) => {
    const created = await imagesService.createWorkspaceImage(workspaceId, {
      bytes: image(h),
    });

    expect(created.url).toBe(workspaceImageUrl(created.id));
    expect(isWorkspaceImageUrl(created.url)).toBe(true);

    const row = await db.workspaceImage.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(row.contentType).toBe(type);
    expect(row.byteSize).toBe(row.bytes.byteLength);
    expect(row.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("accepts an image of exactly the maximum size", async () => {
    const created = await imagesService.createWorkspaceImage(workspaceId, {
      bytes: image(PNG_HEADER, undefined, WORKSPACE_IMAGE_MAX_BYTES),
    });
    const fetched = await imagesService.getWorkspaceImageForOperator(
      memberId,
      created.id,
    );
    expect(fetched?.byteSize).toBe(WORKSPACE_IMAGE_MAX_BYTES);
  });
});

describe("createWorkspaceImage: rejected input writes nothing", () => {
  it("rejects SVG", async () => {
    await expect(
      imagesService.createWorkspaceImage(workspaceId, {
        bytes: new Uint8Array(
          Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
        ),
      }),
    ).rejects.toBeInstanceOf(imagesService.WorkspaceImageUnsupportedTypeError);
    expect(await imageCount()).toBe(0);
  });

  it("rejects text content", async () => {
    await expect(
      imagesService.createWorkspaceImage(workspaceId, {
        bytes: new Uint8Array(
          Buffer.from("<html>pretending to be a png</html>"),
        ),
      }),
    ).rejects.toMatchObject({ code: "IMAGE_UNSUPPORTED_TYPE" });
    expect(await imageCount()).toBe(0);
  });

  it("rejects an empty upload", async () => {
    await expect(
      imagesService.createWorkspaceImage(workspaceId, {
        bytes: new Uint8Array(0),
      }),
    ).rejects.toMatchObject({ code: "IMAGE_INVALID" });
    expect(await imageCount()).toBe(0);
  });

  it("rejects an oversize image before looking at its type", async () => {
    await expect(
      imagesService.createWorkspaceImage(workspaceId, {
        bytes: new Uint8Array(WORKSPACE_IMAGE_MAX_BYTES + 1),
      }),
    ).rejects.toMatchObject({ code: "IMAGE_TOO_LARGE" });
    await expect(
      imagesService.createWorkspaceImage(workspaceId, {
        bytes: image(PNG_HEADER, undefined, WORKSPACE_IMAGE_MAX_BYTES + 1),
      }),
    ).rejects.toBeInstanceOf(imagesService.WorkspaceImageTooLargeError);
    expect(await imageCount()).toBe(0);
  });
});

describe("createWorkspaceImage: dedupe", () => {
  it("returns the same id for identical bytes", async () => {
    const bytes = png("same-bytes");
    const first = await imagesService.createWorkspaceImage(workspaceId, {
      bytes,
    });
    const second = await imagesService.createWorkspaceImage(workspaceId, {
      bytes,
    });

    expect(second).toEqual(first);
    expect(await imageCount()).toBe(1);
  });

  it("collapses concurrent identical uploads into one row", async () => {
    const bytes = png("race");
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        imagesService.createWorkspaceImage(workspaceId, { bytes }),
      ),
    );

    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(await imageCount()).toBe(1);
  });

  it("does not share a row across workspaces", async () => {
    const bytes = png("cross-workspace");
    const mine = await imagesService.createWorkspaceImage(workspaceId, {
      bytes,
    });
    const theirs = await imagesService.createWorkspaceImage(otherWorkspaceId, {
      bytes,
    });

    expect(theirs.id).not.toBe(mine.id);
  });
});

describe("getWorkspaceImageForOperator", () => {
  it("returns the stored bytes, detected type and size", async () => {
    const bytes = image(JPEG_HEADER, "jpeg-fetch");
    const created = await imagesService.createWorkspaceImage(workspaceId, {
      bytes,
    });

    const fetched = await imagesService.getWorkspaceImageForOperator(
      memberId,
      created.id,
    );
    expect(fetched?.contentType).toBe("image/jpeg");
    expect(fetched?.byteSize).toBe(bytes.byteLength);
    expect(Buffer.from(fetched!.bytes).equals(Buffer.from(bytes))).toBe(true);
  });

  it("returns null for an image of a workspace the operator is not a member of", async () => {
    const created = await imagesService.createWorkspaceImage(otherWorkspaceId, {
      bytes: png(),
    });
    expect(
      await imagesService.getWorkspaceImageForOperator(memberId, created.id),
    ).toBeNull();
  });

  it("returns null for an unknown id", async () => {
    expect(
      await imagesService.getWorkspaceImageForOperator(
        memberId,
        "nonexistent-id",
      ),
    ).toBeNull();
  });
});

describe("pruneOrphanWorkspaceImages", () => {
  it("deletes unreferenced old images but keeps those a bookmark uses", async () => {
    const referenced = await imagesService.createWorkspaceImage(workspaceId, {
      bytes: png(),
    });
    const orphan = await imagesService.createWorkspaceImage(workspaceId, {
      bytes: png(),
    });
    const category = await db.category.create({
      data: { workspaceId, name: "Icons" },
    });
    await db.bookmark.create({
      data: {
        workspaceId,
        categoryId: category.id,
        categoryWorkspaceId: workspaceId,
        name: "Keeper",
        url: "https://example.com",
        icon: referenced.url,
      },
    });

    const future = new Date(Date.now() + 60_000);
    const deleted = await imagesService.pruneOrphanWorkspaceImages(future, 500);

    expect(deleted).toBe(1);
    expect(
      await db.workspaceImage.findUnique({ where: { id: orphan.id } }),
    ).toBeNull();
    expect(
      await db.workspaceImage.findUnique({ where: { id: referenced.id } }),
    ).not.toBeNull();
  });

  it("keeps images newer than the cutoff", async () => {
    const fresh = await imagesService.createWorkspaceImage(workspaceId, {
      bytes: png(),
    });
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);

    expect(await imagesService.pruneOrphanWorkspaceImages(cutoff, 500)).toBe(0);
    expect(
      await db.workspaceImage.findUnique({ where: { id: fresh.id } }),
    ).not.toBeNull();
  });

  it("deletes at most batchSize rows per call", async () => {
    for (let i = 0; i < 3; i += 1) {
      await imagesService.createWorkspaceImage(workspaceId, { bytes: png() });
    }
    const future = new Date(Date.now() + 60_000);

    expect(await imagesService.pruneOrphanWorkspaceImages(future, 2)).toBe(2);
    expect(await imageCount()).toBe(1);
    expect(await imagesService.pruneOrphanWorkspaceImages(future, 2)).toBe(1);
  });
});
