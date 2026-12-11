-- Workspace images: pictures uploaded for entities that reference them by the
-- relative path /api/images/<id> (first user: Bookmark.icon). Bytes live in
-- the database, like note images. Additive only. Deduplicated per workspace by
-- sha256; unreferenced rows past a grace period are swept by
-- src/lib/services/workspace-image-retention-scheduler.ts.

-- CreateTable
CREATE TABLE "WorkspaceImage" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceImage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceImage_workspaceId_sha256_key" ON "WorkspaceImage"("workspaceId", "sha256");

-- CreateIndex
CREATE INDEX "WorkspaceImage_createdAt_idx" ON "WorkspaceImage"("createdAt");

-- AddForeignKey
ALTER TABLE "WorkspaceImage" ADD CONSTRAINT "WorkspaceImage_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
