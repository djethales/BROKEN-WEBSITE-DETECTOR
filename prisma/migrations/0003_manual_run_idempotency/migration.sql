ALTER TABLE "ManualRun" ADD COLUMN "idempotencyKey" TEXT;

CREATE UNIQUE INDEX "ManualRun_organizationId_idempotencyKey_key"
    ON "ManualRun"("organizationId", "idempotencyKey");
