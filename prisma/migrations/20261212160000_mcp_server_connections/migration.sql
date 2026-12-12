-- External MCP servers (FR-AGT-004, slice B1): a saved Streamable HTTP endpoint
-- with an encrypted token, the tool catalog it last listed and the operator's
-- allowlist (empty by default), plus the agent's list of target servers
-- (Agent.mcpServerIds, empty by default, no foreign key). Additive only.

-- AlterTable
ALTER TABLE "Agent" ADD COLUMN "mcpServerIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "McpServerConnection" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "headerName" TEXT,
    "encryptedData" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "authTag" TEXT NOT NULL,
    "maskedHint" TEXT NOT NULL,
    "allowInsecureTls" BOOLEAN NOT NULL DEFAULT false,
    "agentAccess" "AssistantAccess" NOT NULL DEFAULT 'NONE',
    "toolCatalog" JSONB NOT NULL DEFAULT '[]',
    "enabledTools" JSONB NOT NULL DEFAULT '[]',
    "toolsRefreshedAt" TIMESTAMP(3),
    "isValid" BOOLEAN,
    "lastCheckedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "McpServerConnection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "McpServerConnection_id_workspaceId_key" ON "McpServerConnection"("id", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "McpServerConnection_workspaceId_prefix_key" ON "McpServerConnection"("workspaceId", "prefix");

-- AddForeignKey
ALTER TABLE "McpServerConnection" ADD CONSTRAINT "McpServerConnection_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
