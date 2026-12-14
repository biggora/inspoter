-- Unreviewed prompt edit by an API token (FR-AGT-007, slice C2): when, which
-- token, and whether an operator still has to look at it. No foreign key on the
-- token id, like Agent.mcpServerIds: revoking or deleting the token must not
-- touch the agent. No backfill: existing agents have no token edit. Additive
-- only.

-- AlterTable
ALTER TABLE "Agent" ADD COLUMN "tokenPromptEditAt" TIMESTAMP(3),
ADD COLUMN "tokenPromptEditTokenId" TEXT,
ADD COLUMN "tokenPromptEditPending" BOOLEAN NOT NULL DEFAULT false;
