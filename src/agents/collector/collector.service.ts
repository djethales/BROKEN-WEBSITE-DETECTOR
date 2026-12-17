import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ENV, type Env } from '../../config/env';
import { toJson } from '../../common/json';
import { PrismaService } from '../../prisma/prisma.module';
import { syncPrimaryUrl, syncSecondaryUrls } from '../../sites/site-urls';
import { mapPayload, planSync } from './field-map';

@Injectable()
export class CollectorService {
  private readonly logger = new Logger(CollectorService.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
  ) {}

  async sync(): Promise<{ upserted: number; disabled: number; skipped: number }> {
    const payload = await this.fetchPayload();
    const mapped = mapPayload(payload, this.env.SITES_FIELD_MAP);
    if (mapped.sites.length === 0) {
      this.logger.error('Endpoint de sites vide ou illisible : aucun site désactivé');
      return { upserted: 0, disabled: 0, skipped: mapped.skipped.length };
    }

    const organizations = await this.prisma.organization.findMany({
      where: { isActive: true },
      select: { id: true, maxUrlsPerSite: true },
    });
    const totals = { upserted: 0, disabled: 0, skipped: mapped.skipped.length };
    for (const organization of organizations) {
      const result = await this.syncOrganization(organization, mapped);
      totals.upserted += result.upserted;
      totals.disabled += result.disabled;
    }
    this.logger.log(
      totals,
      'sites synchronisés',
    );
    return totals;
  }

  private async syncOrganization(
    organization: { id: string; maxUrlsPerSite: number },
    mapped: ReturnType<typeof mapPayload>,
  ): Promise<{ upserted: number; disabled: number }> {
    const organizationId = organization.id;
    const existing = await this.prisma.site.findMany({
      // Les sites créés ou importés par un utilisateur n'appartiennent pas à la
      // source : leur absence de celle-ci ne doit pas les désactiver.
      where: {
        organizationId,
        NOT: { externalId: { startsWith: 'api-' }, sourceStatus: 'manual' },
      },
      select: { id: true, externalId: true, currentState: true, consecutiveFailures: true },
    });
    const plan = planSync(existing, mapped.sites, this.env.SOURCE_STATUS_MAP, mapped.skipped);

    let upserted = 0;
    for (const item of plan.upserts) {
      const site = item.incoming;
      if (site.rejectedUrls.length > 0) {
        this.logger.warn(
          { organizationId, externalId: site.externalId, rejected: site.rejectedUrls },
          'pages refusées : URL invalide ou hôte différent de l’URL principale',
        );
      }
      const shared = {
        name: site.name,
        url: site.url,
        clientName: site.clientName,
        sourceStatus: site.sourceStatus,
        metadata: toJson(site.metadata),
        criticality: site.criticality,
        alertEmails: site.alertEmails,
        monitoringEnabled: item.monitoringEnabled,
      };
      const statePatch = item.currentState
        ? { currentState: item.currentState, stateSince: new Date(), stateReason: null as string | null }
        : {};
      const schedulePatch = item.resetSchedule ? { nextCheckAt: new Date() } : {};
      const saved = await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        // Attend une suppression en cours, pour ne pas recréer le site juste après.
        const [present] = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "Organization" WHERE "id" = ${organizationId} FOR KEY SHARE`;
        const deleted = await tx.deletedSite.findUnique({
          where: {
            organizationId_externalId: { organizationId, externalId: site.externalId },
          },
          select: { externalId: true },
        });
        if (!present || deleted) {
          return false;
        }
        const row = await tx.site.upsert({
          where: {
            organizationId_externalId: {
              organizationId,
              externalId: site.externalId,
            },
          },
          create: {
            externalId: site.externalId,
            organizationId,
            ...shared,
            currentState: item.currentState ?? 'UNKNOWN',
            nextCheckAt: new Date(),
          },
          update: { ...shared, ...statePatch, ...schedulePatch },
          select: { id: true },
        });
        await syncPrimaryUrl(tx, {
          siteId: row.id,
          organizationId,
          url: site.url,
          origin: 'SYNC',
        });
        const pages = await syncSecondaryUrls(tx, {
          siteId: row.id,
          organizationId,
          urls: site.urls,
          limit: organization.maxUrlsPerSite,
        });
        if (pages.overflow.length > 0) {
          this.logger.warn(
            {
              organizationId,
              externalId: site.externalId,
              limit: organization.maxUrlsPerSite,
              ignored: pages.overflow,
            },
            'limite de pages par site atteinte : pages de la source ignorées',
          );
        }
        if (item.resetSchedule) {
          // Sortie de maintenance : comme le site, les pages repartent en UNKNOWN.
          await tx.siteUrl.updateMany({
            where: { siteId: row.id, organizationId },
            data: { nextCheckAt: new Date(), currentState: 'UNKNOWN', stateSince: new Date() },
          });
        }
        return true;
      });
      upserted += saved ? 1 : 0;
    }

    if (plan.disableExternalIds.length > 0) {
      await this.prisma.site.updateMany({
        where: {
          organizationId,
          externalId: { in: plan.disableExternalIds },
        },
        data: { monitoringEnabled: false },
      });
    }
    return { upserted, disabled: plan.disableExternalIds.length };
  }

  private async fetchPayload(): Promise<unknown> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (this.env.SITES_ENDPOINT_TOKEN) {
      headers.authorization = `Bearer ${this.env.SITES_ENDPOINT_TOKEN}`;
    }
    const response = await fetch(this.env.SITES_ENDPOINT_URL, { headers, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) {
      throw new Error(`Endpoint sites HTTP ${response.status}`);
    }
    return (await response.json()) as unknown;
  }
}
