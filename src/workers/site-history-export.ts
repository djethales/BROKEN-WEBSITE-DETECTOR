import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { toJson } from '../common/json';
import { serializeSiteHistoryCsv } from '../common/site-history-csv';
import { PrismaService } from '../prisma/prisma.module';
import { isSiteCycleComplete } from './site-history-export.utils';

@Injectable()
export class SiteHistoryExportService implements OnModuleInit {
  private readonly logger = new Logger(SiteHistoryExportService.name);
  private readonly outputDirectory = join(process.cwd(), 'exports');
  private readonly legacyOutputPath = join(this.outputDirectory, 'notifications.csv');
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    const organizations = await this.prisma.$queryRaw<Array<{ organizationId: string }>>`
      SELECT DISTINCT site."organizationId" AS "organizationId"
      FROM "SiteCycleExport" AS export_snapshot
      INNER JOIN "Site" AS site
        ON site."id" = export_snapshot."siteId"
      ORDER BY site."organizationId"
    `;
    for (const organization of organizations) {
      await this.rebuildCsv(organization.organizationId);
    }
    await this.removeLegacyCsv();
  }

  async captureCompletedCycle(siteId: string): Promise<void> {
    const snapshot = await this.prisma.$transaction(async (tx) => {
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
      return { organizationId: site.organizationId, exportId: snapshot.id };
    });

    if (snapshot) {
      this.logger.log({ siteId, exportId: snapshot.exportId }, 'cycle du site enregistré');
      await this.rebuildCsv(snapshot.organizationId);
    }
  }

  private async rebuildCsv(organizationId: string): Promise<void> {
    const write = this.writeQueue.then(() => this.rebuildOrganizationCsv(organizationId));
    this.writeQueue = write.catch((error: unknown) => {
      this.logger.error(
        { organizationId, error: String(error) },
        'échec de génération du fichier CSV',
      );
    });
    await write;
  }

  private async rebuildOrganizationCsv(organizationId: string): Promise<void> {
    const snapshots = await this.prisma.siteCycleExport.findMany({
      where: { site: { organizationId } },
      orderBy: [{ siteId: 'asc' }, { completedAt: 'asc' }, { id: 'asc' }],
      select: {
        siteId: true,
        siteName: true,
        siteState: true,
        completedAt: true,
        pages: true,
      },
    });
    const content = serializeSiteHistoryCsv(snapshots);
    const outputPath = join(this.outputDirectory, `notifications-${organizationId}.csv`);
    const temporaryPath = `${outputPath}.tmp`;
    await mkdir(this.outputDirectory, { recursive: true });
    await writeFile(temporaryPath, content, { encoding: 'utf8' });
    await rename(temporaryPath, outputPath);
  }

  private async removeLegacyCsv(): Promise<void> {
    try {
      await unlink(this.legacyOutputPath);
      this.logger.log('Ancien export CSV partagé supprimé');
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'ENOENT'
      ) {
        return;
      }
      throw error;
    }
  }
}
