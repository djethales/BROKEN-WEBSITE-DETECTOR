-- CreateTable
CREATE TABLE "DeletedSite" (
    "organizationId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeletedSite_pkey" PRIMARY KEY ("organizationId","externalId")
);

-- CreateIndex
CREATE INDEX "Incident_firstCheckId_idx" ON "Incident"("firstCheckId");

-- CreateIndex
CREATE INDEX "Incident_lastCheckId_idx" ON "Incident"("lastCheckId");

-- CreateIndex
CREATE INDEX "IncidentPage_firstCheckId_idx" ON "IncidentPage"("firstCheckId");

-- CreateIndex
CREATE INDEX "IncidentPage_lastCheckId_idx" ON "IncidentPage"("lastCheckId");

-- AddForeignKey
ALTER TABLE "DeletedSite" ADD CONSTRAINT "DeletedSite_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
