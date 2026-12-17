import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';
import { ENV, type Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.module';
import { defaultJobOptions, QUEUE_NOTIFY } from '../queues/queues';
import { digestMails, type DigestSite } from './incident-digest';
import { disabledRecipients, recipientGroups, recipientsSelect } from './notification-recipients';

/** Un rétablissement plus ancien n'est plus annoncé. */
const RECOVERY_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Incidents encore en cours, ou rétablis depuis peu et annoncés à leur ouverture. */
function incidentsToReport(now: Date): Prisma.IncidentWhereInput[] {
  return [
    { resolvedAt: null },
    {
      resolvedAt: { gte: new Date(now.getTime() - RECOVERY_MAX_AGE_MS) },
      notifiedOpenAt: { not: null },
      notifiedResolvedAt: null,
    },
  ];
}

const isPending = (incident: { resolvedAt: Date | null; notifiedOpenAt: Date | null }) =>
  incident.resolvedAt !== null || incident.notifiedOpenAt === null;

/**
 * Regroupe les pannes d'une organisation dans un seul courriel. Appelé à chaque
 * passage du planificateur : un incident reste « à annoncer » en base tant qu'il
 * n'est pas parti, donc un passage manqué est rattrapé au suivant.
 */
@Injectable()
export class IncidentDigestService {
  private readonly logger = new Logger(IncidentDigestService.name);

  constructor(
    @Inject(ENV)
    private readonly env: Pick<
      Env,
      'ADMIN_ALERT_EMAIL' | 'CYCLE_STALE_MINUTES' | 'DASHBOARD_BASE_URL' | 'MAIL_PROVIDER'
    >,
    private readonly prisma: PrismaService,
    @InjectQueue(QUEUE_NOTIFY) private readonly notifyQueue: Queue,
  ) {}

  /** Une erreur ici ne doit jamais arrêter la surveillance. */
  async sendPending(now = new Date()): Promise<void> {
    if (this.env.MAIL_PROVIDER === 'disabled') {
      // Les incidents restent à annoncer jusqu'au réglage de l'envoi.
      return;
    }
    try {
      const organizations = await this.prisma.organization.findMany({
        where: {
          isActive: true,
          emailNotificationsEnabled: true,
          sites: {
            some: {
              monitoringEnabled: true,
              incidents: {
                some: {
                  OR: [{ resolvedAt: null, notifiedOpenAt: null }, incidentsToReport(now)[1]],
                },
              },
            },
          },
        },
        select: { id: true },
      });
      for (const { id } of organizations) {
        try {
          await this.sendFor(id, now);
        } catch (error) {
          this.logger.error(
            { organizationId: id, error: String(error) },
            'courriel groupé non préparé',
          );
        }
      }
    } catch (error) {
      this.logger.error({ error: String(error) }, 'courriels groupés non préparés');
    }
  }

  private async sendFor(organizationId: string, now: Date): Promise<void> {
    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { name: true, ...recipientsSelect },
    });
    const incidents = await this.prisma.incident.findMany({
      where: { site: { organizationId, monitoringEnabled: true }, OR: incidentsToReport(now) },
      orderBy: [{ site: { name: 'asc' } }, { openedAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        type: true,
        openedAt: true,
        resolvedAt: true,
        notifiedOpenAt: true,
        site: { select: { id: true, name: true, url: true, alertEmails: true } },
        pages: {
          orderBy: [{ siteUrl: { isPrimary: 'desc' } }, { openedAt: 'asc' }],
          select: {
            type: true,
            resolvedAt: true,
            siteUrl: {
              select: { url: true, label: true, stateReason: true, monitoringEnabled: true },
            },
          },
        },
      },
    });
    const pending = incidents.filter(isPending);
    if (!organization || pending.length === 0) {
      return;
    }
    const since = new Date(
      Math.min(...pending.map((item) => (item.resolvedAt ?? item.openedAt).getTime())),
    );
    if (await this.mustWait(organizationId, since, now)) {
      return;
    }

    const broken: DigestSite[] = [];
    const recovered: DigestSite[] = [];
    const stillBroken = new Set(
      incidents.filter((item) => !item.resolvedAt).map((item) => item.site.id),
    );
    for (const incident of incidents) {
      const { site, resolvedAt } = incident;
      // Retombé en panne depuis : seule la panne actuelle est annoncée.
      if (resolvedAt && stillBroken.has(site.id)) {
        continue;
      }
      const pages = incident.pages.length
        ? incident.pages
            .filter((page) => page.siteUrl.monitoringEnabled && (resolvedAt || !page.resolvedAt))
            .map(({ type, siteUrl }) => ({
              url: siteUrl.url,
              label: siteUrl.label,
              type,
              reason: siteUrl.stateReason,
            }))
        : [{ url: site.url, label: null, type: incident.type, reason: null }];
      if (pages.length > 0) {
        (resolvedAt ? recovered : broken).push({
          name: site.name,
          alertEmails: site.alertEmails,
          isNew: isPending(incident),
          pages,
        });
      }
    }

    const mails = [...broken, ...recovered].some((site) => site.isNew)
      ? digestMails(
          { organizationName: organization.name, broken, recovered },
          {
            groups: recipientGroups(organization, this.env.ADMIN_ALERT_EMAIL, organizationId),
            disabled: disabledRecipients(organization, this.env.ADMIN_ALERT_EMAIL),
          },
          new URL('/incidents', this.env.DASHBOARD_BASE_URL).toString(),
        )
      : [];
    if (mails.length === 0) {
      return;
    }
    // Un job par courriel : une adresse refusée ne fait pas renvoyer les autres.
    await this.notifyQueue.addBulk(
      mails.map((mail) => ({ name: 'send-mail', data: mail, opts: defaultJobOptions })),
    );
    const ids = (resolved: boolean) =>
      pending.filter((item) => (item.resolvedAt !== null) === resolved).map((item) => item.id);
    await this.prisma.incident.updateMany({
      where: { id: { in: ids(false) } },
      data: { notifiedOpenAt: now },
    });
    await this.prisma.incident.updateMany({
      where: { id: { in: ids(true) } },
      data: { notifiedResolvedAt: now },
    });
    this.logger.log(
      { organizationId, mails: mails.length, broken: broken.length, recovered: recovered.length },
      'courriel groupé préparé',
    );
  }

  /**
   * Attend la fin des contrôles de la même vague, pour n'envoyer qu'un courriel :
   * pages déjà dues quand le premier changement est survenu, pannes à confirmer,
   * contrôles manuels. L'attente est limitée par CYCLE_STALE_MINUTES.
   */
  private async mustWait(organizationId: string, since: Date, now: Date): Promise<boolean> {
    if (now.getTime() - since.getTime() >= this.env.CYCLE_STALE_MINUTES * 60_000) {
      return false;
    }
    const page = await this.prisma.siteUrl.findFirst({
      where: {
        organizationId,
        monitoringEnabled: true,
        site: { monitoringEnabled: true, currentState: { not: 'MAINTENANCE' } },
        OR: [
          { nextCheckAt: { lte: since } },
          { consecutiveFailures: { gt: 0 }, currentState: { not: 'BROKEN' } },
        ],
      },
      select: { id: true },
    });
    if (page) {
      return true;
    }
    const run = await this.prisma.manualRun.findFirst({
      where: { organizationId, status: { in: ['QUEUED', 'RUNNING'] } },
      select: { id: true },
    });
    return run !== null;
  }
}
