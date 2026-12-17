import { Injectable, Logger } from '@nestjs/common';
import { toJson } from '../common/json';
import { PrismaService } from '../prisma/prisma.module';
import { isSiteCycleComplete } from './site-history.utils';

/** Enregistre en base le relevé de chaque site entièrement contrôlé (export CSV de l'API). */
@Injectable()
export class SiteHistoryService {
  private readonly logger = new Logger(SiteHistoryService.name);

  constructor(private readonly prisma: PrismaService) {}

  async captureCompletedCycle(siteId: string): Promise<void> {
    const exportId = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Site" WHERE "id" = ${siteId} FOR UPDATE`;
      const site = await tx.site.findUnique({
        where: { id: siteId },
        select: {
          id: true,
          organizationId: true,
          name: true,
          currentState: true,
          monitoringEnabled: true,
          urls: {
            where: { monitoringEnabled: true },
            orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
            select: {
              id: true,
              url: true,
              label: true,
              currentState: true,
              lastCheckedAt: true,
              checks: {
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
          },
        },
      });
      if (!site || !site.monitoringEnabled || site.currentState === 'MAINTENANCE') {
        return null;
      }

      const previous = await tx.siteCycleExport.findFirst({
        where: { siteId },
        orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
        select: { pages: true },
      });
      if (!isSiteCycleComplete(site.urls, previous?.pages ?? null)) {
        return null;
      }

      const pages = site.urls.map((page) => {
        const check = page.checks[0];
        if (!check?.verdict) {
          throw new Error(`Contrôle de page invalide pour l’URL ${page.id}.`);
        }
        return {
          siteUrlId: page.id,
          url: page.url,
          label: page.label,
          pageState: page.currentState,
          checkId: check.id,
          checkedAt: check.startedAt.toISOString(),
          verdict: check.verdict,
          incidentType: check.incidentType,
          reason: check.reason,
          durationMs: check.durationMs,
        };
      });

      const snapshot = await tx.siteCycleExport.create({
        data: {
          siteId: site.id,
          siteName: site.name,
          siteState: site.currentState,
          pages: toJson(pages),
        },
      });
      return snapshot.id;
    });

    if (exportId) {
      this.logger.log({ siteId, exportId }, 'cycle du site enregistré');
    }
  }
}
