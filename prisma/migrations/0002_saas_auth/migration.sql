CREATE TYPE "MembershipRole" AS ENUM ('OWNER', 'ADMIN', 'OPERATOR', 'VIEWER');
CREATE TYPE "ManualRunKind" AS ENUM ('SITE', 'BATCH');
CREATE TYPE "ManualRunStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED');

CREATE TABLE "Organization" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Organization_slug_key" ON "Organization"("slug");

CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

CREATE TABLE "Membership" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "MembershipRole" NOT NULL DEFAULT 'VIEWER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Membership_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Membership_organizationId_userId_key"
    ON "Membership"("organizationId", "userId");
CREATE UNIQUE INDEX "Membership_id_organizationId_key"
    ON "Membership"("id", "organizationId");
CREATE INDEX "Membership_userId_idx" ON "Membership"("userId");

CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");
CREATE INDEX "Session_membershipId_expiresAt_idx"
    ON "Session"("membershipId", "expiresAt");

CREATE TABLE "ManualRun" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "requestedByMembershipId" TEXT NOT NULL,
    "kind" "ManualRunKind" NOT NULL,
    "status" "ManualRunStatus" NOT NULL DEFAULT 'QUEUED',
    "siteIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "totalSites" INTEGER NOT NULL DEFAULT 0,
    "completedSites" INTEGER NOT NULL DEFAULT 0,
    "failedSites" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    CONSTRAINT "ManualRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ManualRun_organizationId_createdAt_idx"
    ON "ManualRun"("organizationId", "createdAt");
CREATE INDEX "ManualRun_status_createdAt_idx"
    ON "ManualRun"("status", "createdAt");

CREATE TABLE "ErrorRule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "resourceType" TEXT,
    "urlMatch" TEXT,
    "textMatch" TEXT,
    "statusMatch" TEXT,
    "firstPartyOnly" BOOLEAN,
    "minCount" INTEGER,
    "domCheck" TEXT,
    "verdict" TEXT NOT NULL,
    "incidentType" "IncidentType",
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isBuiltIn" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ErrorRule_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ErrorRule_organizationId_ruleId_key"
    ON "ErrorRule"("organizationId", "ruleId");
CREATE INDEX "ErrorRule_organizationId_isActive_idx"
    ON "ErrorRule"("organizationId", "isActive");

INSERT INTO "Organization" ("id", "name", "slug", "updatedAt")
VALUES ('legacy-default', 'Organisation historique', 'legacy-default', CURRENT_TIMESTAMP);

ALTER TABLE "Site" ADD COLUMN "organizationId" TEXT;
UPDATE "Site" SET "organizationId" = 'legacy-default';
ALTER TABLE "Site" ALTER COLUMN "organizationId" SET NOT NULL;

DROP INDEX "Site_externalId_key";
CREATE UNIQUE INDEX "Site_organizationId_externalId_key"
    ON "Site"("organizationId", "externalId");
CREATE INDEX "Site_organizationId_monitoringEnabled_idx"
    ON "Site"("organizationId", "monitoringEnabled");

ALTER TABLE "Membership"
    ADD CONSTRAINT "Membership_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Membership"
    ADD CONSTRAINT "Membership_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Session"
    ADD CONSTRAINT "Session_membershipId_fkey"
    FOREIGN KEY ("membershipId") REFERENCES "Membership"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ManualRun"
    ADD CONSTRAINT "ManualRun_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ManualRun"
    ADD CONSTRAINT "ManualRun_requestedByMembershipId_organizationId_fkey"
    FOREIGN KEY ("requestedByMembershipId", "organizationId")
    REFERENCES "Membership"("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ErrorRule"
    ADD CONSTRAINT "ErrorRule_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Site"
    ADD CONSTRAINT "Site_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
