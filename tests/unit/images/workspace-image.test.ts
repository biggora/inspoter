import { describe, expect, it } from "vitest";
import {
  WORKSPACE_IMAGE_MAX_BYTES,
  WORKSPACE_IMAGE_URL_PREFIX,
  detectWorkspaceImageType,
  isWorkspaceImageUrl,
  workspaceImageUrl,
} from "@/lib/images/workspace-image";

const ID = "cm1abcdefghijklmnopqrstuv";

describe("workspace image constants", () => {
  it("limits uploads to 512 KiB and uses the /api/images/ prefix", () => {
    expect(WORKSPACE_IMAGE_MAX_BYTES).toBe(524_288);
    expect(WORKSPACE_IMAGE_URL_PREFIX).toBe("/api/images/");
  });
});

describe("workspaceImageUrl", () => {
  it("builds the relative path and round-trips through isWorkspaceImageUrl", () => {
    expect(workspaceImageUrl(ID)).toBe(`/api/images/${ID}`);
    expect(isWorkspaceImageUrl(workspaceImageUrl(ID))).toBe(true);
  });
});

describe("isWorkspaceImageUrl", () => {
  it.each([
    ["a query string", `/api/images/${ID}?x=1`],
    ["a fragment", `/api/images/${ID}#x`],
    ["a trailing slash", `/api/images/${ID}/`],
    ["path traversal", `/api/images/../${ID}`],
    ["a nested traversal", `/api/images/${ID}/../${ID}`],
    ["the note images prefix", `/api/notes/images/${ID}`],
    ["an absolute URL", `https://example.com/api/images/${ID}`],
    ["a protocol-relative URL", `//example.com/api/images/${ID}`],
    ["a missing leading slash", `api/images/${ID}`],
    ["a short id", "/api/images/cabc"],
    ["an uppercase id", `/api/images/C${ID.slice(1).toUpperCase()}`],
    ["an id not starting with c", `/api/images/x${ID.slice(1)}`],
    ["an emoji", "🙂"],
    ["an empty string", ""],
  ])("rejects %s", (_label, src) => {
    expect(isWorkspaceImageUrl(src)).toBe(false);
  });
});

describe("detectWorkspaceImageType", () => {
  it("accepts PNG and rejects SVG", () => {
    const png = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    expect(detectWorkspaceImageType(png)).toBe("image/png");
    expect(
      detectWorkspaceImageType(new Uint8Array(Buffer.from("<svg></svg>"))),
    ).toBeNull();
  });
});
