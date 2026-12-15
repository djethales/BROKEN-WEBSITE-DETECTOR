-- CreateEnum
CREATE TYPE "UrlOrigin" AS ENUM ('SYNC', 'MANUAL');

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "maxUrlsPerSite" INTEGER NOT NULL DEFAULT 10;

-- AlterTable
ALTER TABLE "Check" ADD COLUMN     "siteUrlId" TEXT;

-- AlterTable
ALTER TABLE "ManualRun" ADD COLUMN     "completedPages" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "failedPages" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "totalPages" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "SiteUrl" (
    "id" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "label" TEXT,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "origin" "UrlOrigin" NOT NULL DEFAULT 'MANUAL',
    "monitoringEnabled" BOOLEAN NOT NULL DEFAULT true,
    "currentState" "SiteState" NOT NULL DEFAULT 'UNKNOWN',
    "stateSince" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stateReason" TEXT,
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "lastCheckedAt" TIMESTAMP(3),
    "nextCheckAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SiteUrl_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IncidentPage" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "siteUrlId" TEXT NOT NULL,
    "type" "IncidentType" NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "firstCheckId" TEXT NOT NULL,
    "lastCheckId" TEXT NOT NULL,

    CONSTRAINT "IncidentPage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SiteUrl_organizationId_siteId_idx" ON "SiteUrl"("organizationId", "siteId");

-- CreateIndex
CREATE INDEX "SiteUrl_nextCheckAt_monitoringEnabled_idx" ON "SiteUrl"("nextCheckAt", "monitoringEnabled");

-- CreateIndex
CREATE UNIQUE INDEX "SiteUrl_siteId_url_key" ON "SiteUrl"("siteId", "url");

-- CreateIndex
CREATE INDEX "IncidentPage_siteUrlId_resolvedAt_idx" ON "IncidentPage"("siteUrlId", "resolvedAt");

-- CreateIndex
CREATE UNIQUE INDEX "IncidentPage_incidentId_siteUrlId_key" ON "IncidentPage"("incidentId", "siteUrlId");

-- CreateIndex
CREATE UNIQUE INDEX "Site_id_organizationId_key" ON "Site"("id", "organizationId");

-- CreateIndex
CREATE INDEX "Check_siteUrlId_startedAt_idx" ON "Check"("siteUrlId", "startedAt");

-- AddForeignKey
ALTER TABLE "SiteUrl" ADD CONSTRAINT "SiteUrl_siteId_organizationId_fkey" FOREIGN KEY ("siteId", "organizationId") REFERENCES "Site"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Check" ADD CONSTRAINT "Check_siteUrlId_fkey" FOREIGN KEY ("siteUrlId") REFERENCES "SiteUrl"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncidentPage" ADD CONSTRAINT "IncidentPage_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncidentPage" ADD CONSTRAINT "IncidentPage_siteUrlId_fkey" FOREIGN KEY ("siteUrlId") REFERENCES "SiteUrl"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncidentPage" ADD CONSTRAINT "IncidentPage_firstCheckId_fkey" FOREIGN KEY ("firstCheckId") REFERENCES "Check"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncidentPage" ADD CONSTRAINT "IncidentPage_lastCheckId_fkey" FOREIGN KEY ("lastCheckId") REFERENCES "Check"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Une seule URL principale par site (non exprimable dans schema.prisma).
CREATE UNIQUE INDEX "SiteUrl_one_primary_per_site"
    ON "SiteUrl"("siteId") WHERE "isPrimary";

-- Reprise : l'URL actuelle de chaque site devient sa page principale.
-- L'état de surveillance de la page reprend celui du site ; MAINTENANCE reste
-- porté par le site, la page repart alors en UNKNOWN.
INSERT INTO "SiteUrl" (
    "id", "siteId", "organizationId", "url", "isPrimary", "origin",
    "monitoringEnabled", "currentState", "stateSince", "stateReason",
    "consecutiveFailures", "lastCheckedAt", "nextCheckAt", "createdAt", "updatedAt"
)
SELECT
    gen_random_uuid()::text, s."id", s."organizationId", s."url", true,
    CASE WHEN s."externalId" LIKE 'api-%' THEN 'MANUAL'::"UrlOrigin" ELSE 'SYNC'::"UrlOrigin" END,
    true,
    CASE WHEN s."currentState" = 'MAINTENANCE' THEN 'UNKNOWN'::"SiteState" ELSE s."currentState" END,
    s."stateSince", s."stateReason", s."consecutiveFailures", s."lastCheckedAt",
    s."nextCheckAt", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Site" s;

-- Reprise : chaque incident ouvert reçoit l'URL principale comme page touchée,
-- pour pouvoir être résolu par le nouveau cycle. L'historique des contrôles
-- (Check.siteUrlId) n'est volontairement pas rempli.
INSERT INTO "IncidentPage" (
    "id", "incidentId", "siteUrlId", "type", "openedAt", "firstCheckId", "lastCheckId"
)
SELECT
    gen_random_uuid()::text, i."id", u."id", i."type", i."openedAt",
    i."firstCheckId", i."lastCheckId"
FROM "Incident" i
JOIN "SiteUrl" u ON u."siteId" = i."siteId" AND u."isPrimary"
WHERE i."resolvedAt" IS NULL;
