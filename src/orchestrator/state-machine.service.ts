import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import type { Prisma } from '@prisma/client';
import { INCIDENT_LABELS, type IncidentType, type LogEntry } from '../common/types';
import { PrismaService } from '../prisma/prisma.module';
import { REDIS } from '../redis/redis.module';
import { defaultJobOptions, EVENTS_CHANNEL, QUEUE_NOTIFY } from '../queues/queues';
import { aggregateSiteState, planIncident } from './aggregate';
import { transition } from './transition';

@Injectable()
export class StateMachineService {
  private readonly logger = new Logger(StateMachineService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
    @InjectQueue(QUEUE_NOTIFY) private readonly notifyQueue: Queue,
  ) {}

  /**
   * Applique un contrôle de page : transition de la page, incident unique du
   * site (pages touchées), puis état agrégé du site. La ligne du site est
   * verrouillée pour que deux pages cassées en même temps n'ouvrent pas deux
   * incidents.
   */
  async apply(checkId: string): Promise<void> {
    const check = await this.prisma.check.findUnique({ where: { id: checkId } });
    if (!check?.verdict || !check.siteUrlId) {
      return;
    }
    const verdict = check.verdict;
    const siteUrlId = check.siteUrlId;
    const now = new Date();

    const outcome = await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT "id" FROM "Site" WHERE "id" = ${check.siteId} FOR UPDATE`;
      const site = await tx.site.findUnique({ where: { id: check.siteId } });
      if (!site || !site.monitoringEnabled || site.currentState === 'MAINTENANCE') {
        return null;
      }
      const organization = await tx.organization.findUnique({
        where: { id: site.organizationId },
        select: {
          failureThreshold: true,
          recheckDelayMinutes: true,
          checkIntervalMinutes: true,
        },
      });
      if (!organization) {
        throw new Error(`Organisation introuvable pour le site ${site.id}.`);
      }
      const page = await tx.siteUrl.findFirst({
        where: { id: siteUrlId, siteId: site.id, organizationId: site.organizationId },
      });
      if (!page || !page.monitoringEnabled) {
        return null;
      }
      const open = await tx.incident.findFirst({
        where: { siteId: site.id, resolvedAt: null },
        include: { pages: { where: { resolvedAt: null }, select: { id: true, siteUrlId: true } } },
      });
      const pageEntry = open?.pages.find((entry) => entry.siteUrlId === page.id);
      const otherOpenPages = open
        ? open.pages.filter((entry) => entry.siteUrlId !== page.id).length
        : 0;

      const result = transition(
        {
          currentState: page.currentState,
          consecutiveFailures: page.consecutiveFailures,
          hasOpenIncident: Boolean(pageEntry),
        },
        {
          verdict,
          incidentType: check.incidentType,
          failureThreshold: organization.failureThreshold,
          recheckDelayMinutes: organization.recheckDelayMinutes,
          checkIntervalMinutes: organization.checkIntervalMinutes,
          now,
        },
      );
      const plan = planIncident({
        result,
        siteHasOpenIncident: Boolean(open),
        pageHasOpenEntry: Boolean(pageEntry),
        otherOpenPages,
      });

      await tx.siteUrl.update({
        where: { id: page.id },
        data: {
          currentState: result.currentState,
          consecutiveFailures: result.consecutiveFailures,
          nextCheckAt: result.nextCheckAt,
          stateSince: result.stateChanged ? now : page.stateSince,
          stateReason: check.reason,
          lastCheckedAt: check.startedAt,
        },
      });

      let incidentId: string | null = null;
      let notifyKind: 'open' | 'resolve' | null = null;
      if (plan.incident === 'create' && check.incidentType) {
        const created = await tx.incident.create({
          data: {
            siteId: site.id,
            type: check.incidentType,
            firstCheckId: check.id,
            lastCheckId: check.id,
            pages: {
              create: {
                siteUrlId: page.id,
                type: check.incidentType,
                firstCheckId: check.id,
                lastCheckId: check.id,
              },
            },
          },
        });
        incidentId = created.id;
        notifyKind = 'open';
      } else if (open) {
        if (plan.page === 'open' && check.incidentType) {
          // Aggravation : la page rejoint l'incident en cours, sans notification.
          await tx.incidentPage.upsert({
            where: { incidentId_siteUrlId: { incidentId: open.id, siteUrlId: page.id } },
            create: {
              incidentId: open.id,
              siteUrlId: page.id,
              type: check.incidentType,
              firstCheckId: check.id,
              lastCheckId: check.id,
            },
            update: { type: check.incidentType, resolvedAt: null, lastCheckId: check.id },
          });
        } else if (plan.page === 'touch' && pageEntry) {
          await tx.incidentPage.update({
            where: { id: pageEntry.id },
            data: { lastCheckId: check.id },
          });
        } else if (plan.page === 'resolve' && pageEntry) {
          await tx.incidentPage.update({
            where: { id: pageEntry.id },
            data: { resolvedAt: now, lastCheckId: check.id },
          });
        }
        if (plan.incident === 'resolve') {
          await tx.incident.update({
            where: { id: open.id },
            data: { resolvedAt: now, lastCheckId: check.id },
          });
          incidentId = open.id;
          notifyKind = 'resolve';
        } else if (plan.page !== 'none') {
          await tx.incident.update({ where: { id: open.id }, data: { lastCheckId: check.id } });
        }
      }

      const pages = await tx.siteUrl.findMany({
        where: { siteId: site.id, monitoringEnabled: true },
        select: { currentState: true, stateReason: true, consecutiveFailures: true, nextCheckAt: true },
      });
      const aggregate = aggregateSiteState(pages);
      const siteChanged = aggregate.state !== site.currentState;
      await tx.site.update({
        where: { id: site.id },
        data: {
          currentState: aggregate.state,
          stateSince: siteChanged ? now : site.stateSince,
          stateReason: aggregate.reason,
          // Champs conservés pour compatibilité : résumé des pages.
          consecutiveFailures: Math.max(0, ...pages.map((item) => item.consecutiveFailures)),
          nextCheckAt: pages.length
            ? new Date(Math.min(...pages.map((item) => item.nextCheckAt.getTime())))
            : site.nextCheckAt,
          lastCheckedAt: check.startedAt,
        },
      });
      return {
        siteId: site.id,
        siteState: aggregate.state,
        siteChanged,
        pageState: result.currentState,
        incidentId,
        notifyKind,
      };
    });
    if (!outcome) {
      return;
    }

    await this.redis.publish(
      EVENTS_CHANNEL,
      JSON.stringify({
        type: outcome.siteChanged ? 'state-changed' : 'check-finished',
        siteId: outcome.siteId,
        siteUrlId,
        state: outcome.siteState,
        pageState: outcome.pageState,
        verdict,
        at: now.toISOString(),
      }),
    );
    const { incidentId, notifyKind } = outcome;
    if (incidentId && notifyKind) {
      await this.redis.publish(
        EVENTS_CHANNEL,
        JSON.stringify({
          type: notifyKind === 'open' ? 'incident-opened' : 'incident-resolved',
          siteId: outcome.siteId,
          incidentId,
          at: now.toISOString(),
        }),
      );
      await this.notifyQueue.add(
        'notify',
        { incidentId, kind: notifyKind },
        { ...defaultJobOptions, jobId: `notify:${incidentId}:${notifyKind}` },
      );
    }
    this.logger.log(
      { siteId: outcome.siteId, siteUrlId, state: outcome.siteState, pageState: outcome.pageState, verdict },
      'état mis à jour',
    );
  }
}

export function incidentLabel(type: IncidentType): string {
  return INCIDENT_LABELS[type];
}

export function relevantLogs(entries: LogEntry[]): LogEntry[] {
  return entries.slice(0, 8);
}
