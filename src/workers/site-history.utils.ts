import type { Prisma } from '@prisma/client';

interface PageCheck {
  id: string;
  startedAt: Date;
  verdict: string | null;
  incidentType: string | null;
  reason: string | null;
  durationMs: number;
}

interface CycleCandidatePage {
  id: string;
  url: string;
  label: string | null;
  currentState: string;
  lastCheckedAt: Date | null;
  checks: PageCheck[];
}

export { serializeSiteHistoryCsv, type ExportSnapshot } from '../common/site-history-csv';

function previousCheckIds(value: Prisma.JsonValue): Map<string, string> {
  if (!Array.isArray(value)) {
    throw new Error('Historique CSV invalide : les pages du cycle doivent être une liste.');
  }

  const checkIds = new Map<string, string>();
  for (const item of value) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new Error('Historique CSV invalide : une page du cycle est mal formée.');
    }
    const siteUrlId = item.siteUrlId;
    const checkId = item.checkId;
    if (typeof siteUrlId !== 'string' || typeof checkId !== 'string') {
      throw new Error('Historique CSV invalide : identifiant de page ou de contrôle manquant.');
    }
    checkIds.set(siteUrlId, checkId);
  }
  return checkIds;
}

export function isSiteCycleComplete(
  pages: CycleCandidatePage[],
  previousPages: Prisma.JsonValue | null,
): boolean {
  if (pages.length === 0) {
    return false;
  }

  const previous = previousPages === null ? new Map<string, string>() : previousCheckIds(previousPages);
  return pages.every((page) => {
    const check = page.checks[0];
    return Boolean(
      check &&
        check.verdict !== null &&
        page.lastCheckedAt?.getTime() === check.startedAt.getTime() &&
        previous.get(page.id) !== check.id,
    );
  });
}

