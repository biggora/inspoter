-- Assistant access to app connections (FR-AGT-004), the two operator gates for
-- the app tools of in-app agents: a per-connection ceiling (AppConnection.
-- agentAccess, NONE until the operator opens it) and the agent's explicit list
-- of target connections (Agent.appConnectionIds, empty by default). Additive
-- only; existing rows get the closed defaults.

-- CreateEnum
CREATE TYPE "AssistantAccess" AS ENUM ('NONE', 'READ', 'WRITE');

-- AlterTable
ALTER TABLE "AppConnection" ADD COLUMN "agentAccess" "AssistantAccess" NOT NULL DEFAULT 'NONE';

-- AlterTable
ALTER TABLE "Agent" ADD COLUMN "appConnectionIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
