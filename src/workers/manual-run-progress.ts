import type { Prisma } from '@prisma/client';

type Db = Pick<Prisma.TransactionClient, '$executeRaw'>;

/** Passe l'exécution à RUNNING au démarrage de sa première page. */
export async function markManualRunStarted(
  db: Db,
  manualRunId: string,
  organizationId: string,
): Promise<void> {
  await db.$executeRaw`
    UPDATE "ManualRun"
    SET "status" = 'RUNNING', "startedAt" = COALESCE("startedAt", NOW())
    WHERE "id" = ${manualRunId} AND "organizationId" = ${organizationId}
      AND "status" = 'QUEUED'`;
}

/**
 * Compte une page terminée, en une seule requête atomique : les exécutions
 * concurrentes sont sérialisées par le verrou de ligne de PostgreSQL. Le total
 * attendu vaut GREATEST(totalPages, totalSites) pour les exécutions créées
 * avant les pages multiples (totalPages = 0).
 */
export async function recordManualRunPage(
  db: Db,
  manualRunId: string,
  organizationId: string,
  outcome: 'completed' | 'failed',
): Promise<void> {
  const completed = outcome === 'completed' ? 1 : 0;
  const failed = outcome === 'failed' ? 1 : 0;
  await db.$executeRaw`
    UPDATE "ManualRun"
    SET "completedPages" = "completedPages" + ${completed},
        "failedPages" = "failedPages" + ${failed},
        "startedAt" = COALESCE("startedAt", NOW()),
        "status" = CASE
          WHEN "completedPages" + "failedPages" + 1 >= GREATEST("totalPages", "totalSites")
          THEN 'COMPLETED'::"ManualRunStatus"
          ELSE 'RUNNING'::"ManualRunStatus" END,
        "finishedAt" = CASE
          WHEN "completedPages" + "failedPages" + 1 >= GREATEST("totalPages", "totalSites")
          THEN NOW() ELSE NULL END
    WHERE "id" = ${manualRunId} AND "organizationId" = ${organizationId}
      AND "status" IN ('QUEUED', 'RUNNING')`;
}
