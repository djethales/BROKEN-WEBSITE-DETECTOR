import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ENV, type Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.module';
import { completeCyclePage } from '../webhooks/notification-cycle';
import type { DuePage } from './dispatch-due-sites';

/**
 * Suit chaque passage de planification d'une organisation, du choix des sites
 * jusqu'au dernier contrôle. Une erreur ici ne doit jamais arrêter la surveillance.
 */
@Injectable()
export class NotificationCycleService {
  private readonly logger = new Logger(NotificationCycleService.name);

  constructor(
    @Inject(ENV) private readonly env: Pick<Env, 'CYCLE_STALE_MINUTES'>,
    private readonly prisma: PrismaService,
  ) {}

  /** Ouvre un cycle par organisation dont le webhook est actif ; renvoie son identifiant. */
  async open(pages: DuePage[]): Promise<Map<string, string>> {
    const cycles = new Map<string, string>();
    const organizationIds = [...new Set(pages.map((page) => page.organizationId))];
    if (organizationIds.length === 0) {
      return cycles;
    }
    try {
      const enabled = await this.prisma.organization.findMany({
        where: { id: { in: organizationIds }, webhookNotificationsEnabled: true },
        select: { id: true },
      });
      for (const { id: organizationId } of enabled) {
        const pageIds = pages
          .filter((page) => page.organizationId === organizationId)
          .map((page) => page.id);
        const cycle = await this.prisma.notificationCycle.create({
          data: { organizationId, pageIds, pendingPageIds: pageIds },
          select: { id: true },
        });
        cycles.set(organizationId, cycle.id);
      }
    } catch (error) {
      this.logger.error({ error: String(error) }, 'cycle de notification non ouvert');
    }
    return cycles;
  }

  async completePage(cycleId: string, pageId: string): Promise<void> {
    try {
      const finished = await this.prisma.$transaction((tx: Prisma.TransactionClient) =>
        completeCyclePage(tx, cycleId, pageId),
      );
      if (finished) {
        this.logger.log({ cycleId }, 'cycle de notification terminé');
      }
    } catch (error) {
      this.logger.error(
        { cycleId, pageId, error: String(error) },
        'cycle de notification non mis à jour',
      );
    }
  }

  /** Termine les cycles dont des contrôles ont disparu, par exemple après l'arrêt du worker. */
  async closeAbandoned(
    isQueued: (pageId: string, cycleId: string) => Promise<boolean>,
  ): Promise<void> {
    try {
      const before = new Date(Date.now() - this.env.CYCLE_STALE_MINUTES * 60_000);
      const cycles = await this.prisma.notificationCycle.findMany({
        where: { finishedAt: null, updatedAt: { lt: before } },
        select: { id: true, pendingPageIds: true },
      });
      for (const cycle of cycles) {
        for (const pageId of cycle.pendingPageIds) {
          if (!(await isQueued(pageId, cycle.id))) {
            await this.completePage(cycle.id, pageId);
          }
        }
      }
    } catch (error) {
      this.logger.error(
        { error: String(error) },
        'cycles de notification abandonnés non vérifiés',
      );
    }
  }
}
