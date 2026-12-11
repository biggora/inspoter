-- App connections for the self-hosted app dashboard widgets (AdGuard Home,
-- Radarr, Sonarr, Lidarr, Prowlarr, qBittorrent, Seerr, MySpeed): a
-- workspace-scoped link to one application (base URL + encrypted credentials)
-- that widgets reference by id. Additive only.
--
-- The new DashboardWidgetKind values are not used in this migration, so the
-- PostgreSQL restriction on using a freshly added enum value inside the same
-- transaction does not apply.
ALTER TYPE "DashboardWidgetKind" ADD VALUE 'ADGUARD';
ALTER TYPE "DashboardWidgetKind" ADD VALUE 'RADARR';
ALTER TYPE "DashboardWidgetKind" ADD VALUE 'SONARR';
ALTER TYPE "DashboardWidgetKind" ADD VALUE 'LIDARR';
ALTER TYPE "DashboardWidgetKind" ADD VALUE 'PROWLARR';
ALTER TYPE "DashboardWidgetKind" ADD VALUE 'QBITTORRENT';
ALTER TYPE "DashboardWidgetKind" ADD VALUE 'SEERR';
ALTER TYPE "DashboardWidgetKind" ADD VALUE 'MYSPEED';

-- CreateEnum
CREATE TYPE "AppIntegration" AS ENUM ('ADGUARD', 'RADARR', 'SONARR', 'LIDARR', 'PROWLARR', 'QBITTORRENT', 'SEERR', 'MYSPEED');

-- CreateTable
CREATE TABLE "AppConnection" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "app" "AppIntegration" NOT NULL,
    "label" TEXT NOT NULL,
    "baseUrl" TEXT NOT NULL,
    "publicUrl" TEXT,
    "encryptedData" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "authTag" TEXT NOT NULL,
    "maskedHint" TEXT NOT NULL,
    "allowInsecureTls" BOOLEAN NOT NULL DEFAULT false,
    "isValid" BOOLEAN,
    "lastCheckedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppConnection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AppConnection_id_workspaceId_key" ON "AppConnection"("id", "workspaceId");

-- CreateIndex
CREATE INDEX "AppConnection_workspaceId_app_idx" ON "AppConnection"("workspaceId", "app");

-- AddForeignKey
ALTER TABLE "AppConnection" ADD CONSTRAINT "AppConnection_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
