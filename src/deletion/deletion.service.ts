import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.module';
import { LEGACY_ORGANIZATION_ID } from '../tenancy/tenancy.constants';

type Tx = Prisma.TransactionClient;

/** Un historique volumineux peut demander plus que les 5 secondes par défaut. */
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 120_000 };

const FINISHED_RUNS = { status: { in: ['COMPLETED', 'FAILED'] } } satisfies Prisma.ManualRunWhereInput;

/**
 * Suppressions définitives. Chaque opération tient dans une transaction qui
 * verrouille l'organisation puis ses sites : un contrôle ou une synchronisation
 * en cours attend, puis constate que les données n'existent plus.
 */
@Injectable()
export class DeletionService {
  private readonly logger = new Logger(DeletionService.name);

  constructor(private readonly prisma: PrismaService) {}

  async deleteSite(user: AuthenticatedUser, siteId: string) {
    return this.run(user, 'site supprimé', async (tx) => {
      await this.requireSite(tx, user.organizationId, siteId);
      return this.removeSites(tx, user.organizationId, siteId);
    });
  }

  async clearSiteHistory(user: AuthenticatedUser, siteId: string) {
    return this.run(user, 'historique du site effacé', async (tx) => {
      await this.requireSite(tx, user.organizationId, siteId);
      return this.removeHistory(tx, user.organizationId, siteId);
    });
  }

  async clearSites(user: AuthenticatedUser, organizationId: string) {
    this.assertCurrent(user, organizationId);
    return this.run(user, 'liste des sites vidée', (tx) =>
      this.removeSites(tx, user.organizationId),
    );
  }

  async clearHistory(user: AuthenticatedUser, organizationId: string) {
    this.assertCurrent(user, organizationId);
    return this.run(user, 'historique de l’organisation effacé', async (tx) => {
      const removed = await this.removeHistory(tx, user.organizationId);
      await tx.manualRun.deleteMany({
        where: { organizationId: user.organizationId, ...FINISHED_RUNS },
      });
      return removed;
    });
  }

  /** Remet l'organisation à neuf ; ses membres, son nom et son nom court restent. */
  async resetOrganization(user: AuthenticatedUser, organizationId: string) {
    this.assertCurrent(user, organizationId);
    return this.run(user, 'organisation réinitialisée', (tx) =>
      this.removeAllData(tx, user.organizationId),
    );
  }

  /** Vérifications faites avant de demander le mot de passe. */
  assertOrganizationDeletable(user: AuthenticatedUser, organizationId: string): void {
    this.assertCurrent(user, organizationId);
    if (!user.isPlatformOwner || user.role !== 'OWNER') {
      throw new ForbiddenException('Seul le propriétaire peut supprimer une organisation.');
    }
    if (user.organizationId === LEGACY_ORGANIZATION_ID) {
      throw new BadRequestException('L’organisation par défaut ne peut pas être supprimée.');
    }
  }

  /** Renvoie l'organisation dans laquelle la session du propriétaire continue. */
  async deleteOrganization(user: AuthenticatedUser, organizationId: string) {
    this.assertOrganizationDeletable(user, organizationId);
    return this.run(user, 'organisation supprimée', async (tx) => {
      const home = await tx.membership.findUnique({
        where: {
          organizationId_userId: { organizationId: LEGACY_ORGANIZATION_ID, userId: user.userId },
        },
        select: { id: true },
      });
      if (!home) {
        throw new ForbiddenException('Seul le propriétaire peut supprimer une organisation.');
      }
      await this.removeAllData(tx, user.organizationId);
      // Sans ce déplacement, le propriétaire serait déconnecté avec l'organisation.
      await tx.session.updateMany({
        where: { membership: { organizationId: user.organizationId, userId: user.userId } },
        data: { membershipId: home.id },
      });
      const members = await tx.membership.findMany({
        where: { organizationId: user.organizationId },
        select: { userId: true },
      });
      await tx.membership.deleteMany({ where: { organizationId: user.organizationId } });
      // Une personne membre d'une autre organisation garde son compte.
      const users = await tx.user.deleteMany({
        where: {
          id: { in: members.map(({ userId }) => userId), not: user.userId },
          memberships: { none: {} },
        },
      });
      await tx.organization.delete({ where: { id: user.organizationId } });
      return { users: users.count, organizationId: LEGACY_ORGANIZATION_ID };
    });
  }

  /** Les onglets partagent la session : l'un peut avoir changé d'organisation. */
  private assertCurrent(user: AuthenticatedUser, organizationId: string): void {
    if (organizationId !== user.organizationId) {
      throw new ConflictException(
        'Vous avez changé d’organisation dans un autre onglet. Rechargez la page avant de recommencer.',
      );
    }
  }

  private async run<T extends object>(
    user: AuthenticatedUser,
    action: string,
    work: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    const result = await this.prisma.$transaction(async (tx: Tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${user.organizationId} FOR UPDATE`;
      return work(tx);
    }, TRANSACTION_OPTIONS);
    this.logger.warn(
      { ...result, organizationId: user.organizationId, userId: user.userId },
      action,
    );
    return result;
  }

  private async requireSite(tx: Tx, organizationId: string, siteId: string): Promise<void> {
    const site = await tx.site.findFirst({ where: { id: siteId, organizationId }, select: { id: true } });
    if (!site) {
      throw new NotFoundException('Site introuvable.');
    }
  }

  private async lockSites(tx: Tx, organizationId: string, siteId?: string): Promise<void> {
    await tx.$queryRaw`
      SELECT "id" FROM "Site"
      WHERE "organizationId" = ${organizationId}
        AND (${siteId ?? null}::text IS NULL OR "id" = ${siteId ?? null})
      ORDER BY "id" FOR UPDATE`;
  }

  /** Les incidents d'abord : ils empêchent la suppression de leurs contrôles. */
  private async removeChecks(tx: Tx, organizationId: string, siteId?: string) {
    const where = { site: { organizationId }, ...(siteId ? { siteId } : {}) };
    const incidents = await tx.incident.deleteMany({ where });
    const checks = await tx.check.deleteMany({ where });
    if (siteId) {
      // Les cycles décrivent plusieurs sites : seul celui-ci en est retiré.
      await tx.$executeRaw`
        UPDATE "NotificationCycle"
        SET "sites" = (
          SELECT COALESCE(jsonb_agg(item), '[]'::jsonb)
          FROM jsonb_array_elements("sites") AS item
          WHERE item->>'siteId' <> ${siteId}
        )
        WHERE "organizationId" = ${organizationId}
          AND jsonb_typeof("sites") = 'array'
          AND "sites" @> jsonb_build_array(jsonb_build_object('siteId', ${siteId}::text))`;
    } else {
      await tx.notificationCycle.deleteMany({
        where: { organizationId, finishedAt: { not: null } },
      });
    }
    return { incidents: incidents.count, checks: checks.count };
  }

  private async removeHistory(tx: Tx, organizationId: string, siteId?: string) {
    await this.lockSites(tx, organizationId, siteId);
    const removed = await this.removeChecks(tx, organizationId, siteId);
    await tx.siteCycleExport.deleteMany({
      where: { site: { organizationId }, ...(siteId ? { siteId } : {}) },
    });
    // Sans historique, l'état n'est plus connu : un nouveau contrôle est dû.
    const now = new Date();
    const unknown = {
      currentState: 'UNKNOWN',
      stateSince: now,
      stateReason: null,
      consecutiveFailures: 0,
      lastCheckedAt: null,
      nextCheckAt: now,
    } as const;
    await tx.siteUrl.updateMany({
      where: { organizationId, ...(siteId ? { siteId } : {}) },
      data: unknown,
    });
    const sites = { organizationId, ...(siteId ? { id: siteId } : {}) };
    await tx.site.updateMany({
      where: { ...sites, currentState: { not: 'MAINTENANCE' } },
      data: unknown,
    });
    await tx.site.updateMany({
      where: { ...sites, currentState: 'MAINTENANCE' },
      data: { lastCheckedAt: null, consecutiveFailures: 0 },
    });
    return removed;
  }

  private async removeSites(tx: Tx, organizationId: string, siteId?: string) {
    const where = { organizationId, ...(siteId ? { id: siteId } : {}) };
    await this.lockSites(tx, organizationId, siteId);
    // Mémorise les sites de la source, que la synchronisation recréerait sinon.
    const fromSource = await tx.site.findMany({
      where: { ...where, NOT: { externalId: { startsWith: 'api-' }, sourceStatus: 'manual' } },
      select: { externalId: true },
    });
    await tx.deletedSite.createMany({
      data: fromSource.map(({ externalId }) => ({ organizationId, externalId })),
      skipDuplicates: true,
    });
    const removed = await this.removeChecks(tx, organizationId, siteId);
    const sites = await tx.site.deleteMany({ where });
    return { sites: sites.count, ...removed };
  }

  private async removeAllData(tx: Tx, organizationId: string) {
    const removed = await this.removeSites(tx, organizationId);
    const where = { organizationId };
    // Remise à neuf : les sites de la source pourront revenir.
    await tx.deletedSite.deleteMany({ where });
    await tx.manualRun.deleteMany({ where });
    await tx.notificationCycle.deleteMany({ where });
    await tx.errorRule.deleteMany({ where });
    await tx.webhookToken.deleteMany({ where });
    await tx.notificationEmail.deleteMany({ where });
    await tx.$executeRaw`
      UPDATE "Organization"
      SET "maxUrlsPerSite" = DEFAULT,
          "maxSitesPerCycle" = DEFAULT,
          "checkIntervalMinutes" = DEFAULT,
          "recheckDelayMinutes" = DEFAULT,
          "failureThreshold" = DEFAULT,
          "emailNotificationsEnabled" = DEFAULT,
          "webhookNotificationsEnabled" = DEFAULT,
          "adminEmailEnabled" = DEFAULT,
          "updatedAt" = NOW()
      WHERE "id" = ${organizationId}`;
    return removed;
  }
}
