CREATE TABLE "SiteCycleExport" (
    "id" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "siteName" TEXT NOT NULL,
    "siteState" "SiteState" NOT NULL,
    "completedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pages" JSONB NOT NULL,

    CONSTRAINT "SiteCycleExport_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SiteCycleExport_siteId_completedAt_idx"
    ON "SiteCycleExport"("siteId", "completedAt");

ALTER TABLE "SiteCycleExport"
    ADD CONSTRAINT "SiteCycleExport_siteId_fkey"
    FOREIGN KEY ("siteId") REFERENCES "Site"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
