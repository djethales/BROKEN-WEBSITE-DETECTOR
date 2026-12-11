import type { Prisma, UrlOrigin } from '@prisma/client';
import { aggregateSiteState } from '../orchestrator/aggregate';

type Db = Pick<Prisma.TransactionClient, 'siteUrl' | 'incidentPage'>;

/** Clé de comparaison d'URL (hôte en minuscules, forme normalisée). */
export function urlKey(url: string): string {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
}

/** Même hôte exact (port compris) : www.ex.com ≠ ex.com ≠ shop.ex.com. */
export function sameHost(a: string, b: string): boolean {
  try {
    return new URL(a).host === new URL(b).host;
  } catch {
    return false;
  }
}

/**
 * Fait de `url` la page principale du site. L'ancienne page principale et les
 * pages d'un autre hôte sont désactivées (jamais supprimées) et retirées de
 * l'incident en cours. À appeler dans une transaction.
 */
export async function syncPrimaryUrl(
  db: Db,
  input: { siteId: string; organizationId: string; url: string; origin: UrlOrigin },
): Promise<void> {
  const pages = await db.siteUrl.findMany({
    where: { siteId: input.siteId, organizationId: input.organizationId },
    select: { id: true, url: true, isPrimary: true, monitoringEnabled: true },
  });
  const current = pages.find((page) => page.isPrimary);
  const key = urlKey(input.url);
  if (current && urlKey(current.url) === key) {
    if (!current.monitoringEnabled) {
      await db.siteUrl.update({
        where: { id: current.id },
        data: { monitoringEnabled: true, nextCheckAt: new Date() },
      });
    }
    return;
  }

  const toDisable = new Set<string>();
  if (current) {
    // Libère l'index « une seule page principale » avant d'en désigner une autre.
    await db.siteUrl.update({ where: { id: current.id }, data: { isPrimary: false } });
    toDisable.add(current.id);
  }
  const target = pages.find((page) => urlKey(page.url) === key);
  if (target) {
    await db.siteUrl.update({
      where: { id: target.id },
      data: { isPrimary: true, monitoringEnabled: true, nextCheckAt: new Date() },
    });
  } else {
    await db.siteUrl.create({
      data: {
        siteId: input.siteId,
        organizationId: input.organizationId,
        url: input.url,
        isPrimary: true,
        origin: input.origin,
      },
    });
  }
  for (const page of pages) {
    if (page.id !== target?.id && !sameHost(page.url, input.url)) {
      toDisable.add(page.id);
    }
  }
  toDisable.delete(target?.id ?? '');
  await disablePages(db, [...toDisable]);
}

/** Désactive des pages et clôt leur participation à un incident ouvert. */
export async function disablePages(db: Db, siteUrlIds: string[]): Promise<void> {
  if (siteUrlIds.length === 0) {
    return;
  }
  await db.siteUrl.updateMany({
    where: { id: { in: siteUrlIds } },
    data: { monitoringEnabled: false },
  });
  await db.incidentPage.updateMany({
    where: { siteUrlId: { in: siteUrlIds }, resolvedAt: null },
    data: { resolvedAt: new Date() },
  });
}

export interface ExistingPage {
  id: string;
  url: string;
  label: string | null;
  isPrimary: boolean;
  origin: UrlOrigin;
  monitoringEnabled: boolean;
}

export interface SecondaryPlan {
  create: Array<{ url: string; label: string | null }>;
  enable: Array<{ id: string; label: string | null }>;
  relabel: Array<{ id: string; label: string | null }>;
  disable: string[];
  /** URL de la source non ajoutées faute de place (limite de l'organisation). */
  overflow: string[];
}

/**
 * Plan de synchronisation des pages supplémentaires d'origine SYNC.
 * - Les pages MANUAL ne sont jamais modifiées, mais comptent dans la limite.
 * - Une page SYNC absente de la source est désactivée.
 * - Une page SYNC déjà active et toujours présente est gardée, même si la
 *   limite a baissé : seuls les nouveaux ajouts sont bloqués.
 * - Les nouvelles pages sont ajoutées dans l'ordre de la source.
 * `incoming` doit déjà être filtré (même hôte, sans l'URL principale).
 */
export function planSecondaryPages(input: {
  existing: ExistingPage[];
  incoming: Array<{ url: string; label: string | null }>;
  limit: number;
}): SecondaryPlan {
  const plan: SecondaryPlan = { create: [], enable: [], relabel: [], disable: [], overflow: [] };
  const incomingByKey = new Map(input.incoming.map((item) => [urlKey(item.url), item]));
  const existingByKey = new Map(input.existing.map((page) => [urlKey(page.url), page]));

  let active = input.existing.filter(
    (page) => page.monitoringEnabled && (page.isPrimary || page.origin === 'MANUAL'),
  ).length;
  for (const page of input.existing) {
    if (page.isPrimary || page.origin !== 'SYNC' || !page.monitoringEnabled) {
      continue;
    }
    const wanted = incomingByKey.get(urlKey(page.url));
    if (!wanted) {
      plan.disable.push(page.id);
      continue;
    }
    active += 1;
    if (wanted.label !== page.label) {
      plan.relabel.push({ id: page.id, label: wanted.label });
    }
  }

  for (const item of input.incoming) {
    const page = existingByKey.get(urlKey(item.url));
    if (page && (page.isPrimary || page.origin === 'MANUAL' || page.monitoringEnabled)) {
      continue; // déjà comptée, ou page manuelle laissée telle quelle
    }
    if (active >= input.limit) {
      plan.overflow.push(item.url);
      continue;
    }
    active += 1;
    if (page) {
      plan.enable.push({ id: page.id, label: item.label });
    } else {
      plan.create.push(item);
    }
  }
  return plan;
}

/**
 * Applique la synchronisation des pages supplémentaires d'un site. À appeler
 * dans la même transaction, après syncPrimaryUrl.
 */
export async function syncSecondaryUrls(
  db: Db,
  input: {
    siteId: string;
    organizationId: string;
    urls: Array<{ url: string; label: string | null }>;
    limit: number;
  },
): Promise<SecondaryPlan> {
  const existing = await db.siteUrl.findMany({
    where: { siteId: input.siteId, organizationId: input.organizationId },
    select: {
      id: true,
      url: true,
      label: true,
      isPrimary: true,
      origin: true,
      monitoringEnabled: true,
    },
  });
  const plan = planSecondaryPages({ existing, incoming: input.urls, limit: input.limit });
  for (const item of plan.create) {
    await db.siteUrl.create({
      data: {
        siteId: input.siteId,
        organizationId: input.organizationId,
        url: item.url,
        label: item.label,
        origin: 'SYNC',
      },
    });
  }
  for (const item of plan.enable) {
    await db.siteUrl.update({
      where: { id: item.id },
      data: {
        monitoringEnabled: true,
        label: item.label,
        currentState: 'UNKNOWN',
        consecutiveFailures: 0,
        nextCheckAt: new Date(),
      },
    });
  }
  for (const item of plan.relabel) {
    await db.siteUrl.update({ where: { id: item.id }, data: { label: item.label } });
  }
  await disablePages(db, plan.disable);
  return plan;
}

/**
 * Recalcule l'état agrégé d'un site après un changement de ses pages
 * (désactivation…). Un site en MAINTENANCE garde son état.
 */
export async function refreshSiteState(
  db: Pick<Prisma.TransactionClient, 'site' | 'siteUrl'>,
  siteId: string,
): Promise<void> {
  const site = await db.site.findUnique({
    where: { id: siteId },
    select: { currentState: true, stateReason: true },
  });
  if (!site || site.currentState === 'MAINTENANCE') {
    return;
  }
  const pages = await db.siteUrl.findMany({
    where: { siteId, monitoringEnabled: true },
    select: { currentState: true, stateReason: true },
  });
  const aggregate = aggregateSiteState(pages);
  if (aggregate.state === site.currentState && aggregate.reason === site.stateReason) {
    return;
  }
  await db.site.update({
    where: { id: siteId },
    data: {
      currentState: aggregate.state,
      stateReason: aggregate.reason,
      ...(aggregate.state !== site.currentState ? { stateSince: new Date() } : {}),
    },
  });
}
