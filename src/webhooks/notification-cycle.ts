import type { IncidentType, Prisma, SiteState, Verdict } from '@prisma/client';
import { toJson } from '../common/json';

/** Cycles conservés par organisation, et nombre maximal renvoyé par le webhook. */
export const MAX_STORED_CYCLES = 50;

/** Ce que reçoit le programme externe pour chaque site du cycle. */
export interface CycleSiteReport {
  siteId: string;
  name: string;
  url: string;
  clientName: string | null;
  state: SiteState;
  reason: string | null;
  /** Incidents ouverts ou résolus pendant le cycle. */
  notifications: Array<{
    incidentId: string;
    event: 'OPENED' | 'RESOLVED';
    incidentType: IncidentType;
    at: string;
  }>;
  pages: Array<{
    pageId: string;
    url: string;
    label: string | null;
    state: SiteState;
    /** null : la page n'a pas pu être contrôlée pendant ce cycle. */
    check: {
      id: string;
      checkedAt: string;
      verdict: Verdict | null;
      incidentType: IncidentType | null;
      reason: string | null;
      durationMs: number;
    } | null;
  }>;
}

type Tx = Prisma.TransactionClient;

/**
 * Retire une page du cycle ; la dernière termine le cycle et fige son résultat.
 * Sans effet si la page est déjà comptée : un job rejoué ne fausse pas le cycle.
 */
export async function completeCyclePage(
  tx: Tx,
  cycleId: string,
  pageId: string,
  now = new Date(),
): Promise<boolean> {
  await tx.$queryRaw`SELECT "id" FROM "NotificationCycle" WHERE "id" = ${cycleId} FOR UPDATE`;
  const cycle = await tx.notificationCycle.findUnique({
    where: { id: cycleId },
    select: {
      organizationId: true,
      startedAt: true,
      finishedAt: true,
      pageIds: true,
      pendingPageIds: true,
    },
  });
  if (!cycle || cycle.finishedAt) {
    return false;
  }
  const pendingPageIds = cycle.pendingPageIds.filter((id) => id !== pageId);
  if (pendingPageIds.length > 0) {
    await tx.notificationCycle.update({ where: { id: cycleId }, data: { pendingPageIds } });
    return false;
  }
  const sites = await buildReport(tx, cycle);
  await tx.notificationCycle.update({
    where: { id: cycleId },
    data: { pendingPageIds, finishedAt: now, sites: toJson(sites) },
  });
  const outdated = await tx.notificationCycle.findMany({
    where: { organizationId: cycle.organizationId, finishedAt: { not: null } },
    orderBy: [{ finishedAt: 'desc' }, { id: 'desc' }],
    skip: MAX_STORED_CYCLES,
    select: { id: true },
  });
  if (outdated.length > 0) {
    await tx.notificationCycle.deleteMany({ where: { id: { in: outdated.map(({ id }) => id) } } });
  }
  return true;
}

async function buildReport(
  tx: Tx,
  cycle: { organizationId: string; startedAt: Date; pageIds: string[] },
): Promise<CycleSiteReport[]> {
  const { organizationId, startedAt } = cycle;
  const pages = await tx.siteUrl.findMany({
    where: { id: { in: cycle.pageIds }, organizationId },
    orderBy: [{ siteId: 'asc' }, { isPrimary: 'desc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      url: true,
      label: true,
      currentState: true,
      site: {
        select: {
          id: true,
          name: true,
          url: true,
          clientName: true,
          currentState: true,
          stateReason: true,
        },
      },
      checks: {
        where: { startedAt: { gte: startedAt } },
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        take: 1,
        select: {
          id: true,
          startedAt: true,
          verdict: true,
          incidentType: true,
          reason: true,
          durationMs: true,
        },
      },
    },
  });
  const sites = new Map<string, CycleSiteReport>();
  for (const { site, checks, ...page } of pages) {
    const report: CycleSiteReport = sites.get(site.id) ?? {
      siteId: site.id,
      name: site.name,
      url: site.url,
      clientName: site.clientName,
      state: site.currentState,
      reason: site.stateReason,
      notifications: [],
      pages: [],
    };
    sites.set(site.id, report);
    const check = checks[0];
    report.pages.push({
      pageId: page.id,
      url: page.url,
      label: page.label,
      state: page.currentState,
      check: check
        ? {
            id: check.id,
            checkedAt: check.startedAt.toISOString(),
            verdict: check.verdict,
            incidentType: check.incidentType,
            reason: check.reason,
            durationMs: check.durationMs,
          }
        : null,
    });
  }

  const incidents = await tx.incident.findMany({
    where: {
      siteId: { in: [...sites.keys()] },
      OR: [{ openedAt: { gte: startedAt } }, { resolvedAt: { gte: startedAt } }],
    },
    orderBy: [{ openedAt: 'asc' }, { id: 'asc' }],
    select: { id: true, siteId: true, type: true, openedAt: true, resolvedAt: true },
  });
  for (const incident of incidents) {
    const events = [
      ['OPENED', incident.openedAt],
      ['RESOLVED', incident.resolvedAt],
    ] as const;
    for (const [event, at] of events) {
      if (at && at >= startedAt) {
        sites.get(incident.siteId)?.notifications.push({
          incidentId: incident.id,
          event,
          incidentType: incident.type,
          at: at.toISOString(),
        });
      }
    }
  }
  return [...sites.values()];
}
