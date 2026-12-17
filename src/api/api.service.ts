import { randomUUID } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { MembershipRole, Prisma, SiteState } from '@prisma/client';
import type { Queue } from 'bullmq';
import { canSeeOwnerEmail } from '../tenancy/owner-privacy';
import { LEGACY_ORGANIZATION_ID } from '../tenancy/tenancy.constants';
import { PrismaService } from '../prisma/prisma.module';
import { AuthenticatedUser } from '../auth/auth.types';
import { hashPassword } from '../auth/password';
import { errorRuleSchema } from '../rules/rules.schema';
import { isPatternTooSlow } from '../rules/safe-pattern';
import { defaultJobOptions, QUEUE_INSPECT } from '../queues/queues';
import { serializeSiteHistoryCsv } from '../common/site-history-csv';
import {
  disablePages,
  refreshSiteState,
  sameHost,
  syncPrimaryUrl,
  urlKey,
} from '../sites/site-urls';
import {
  AddMemberDto,
  CheckQueryDto,
  CreateOrganizationDto,
  CreateRuleDto,
  CreateSiteDto,
  IncidentQueryDto,
  ManualRunQueryDto,
  PaginationDto,
  RuleQueryDto,
  SiteQueryDto,
  SiteUrlInputDto,
  UpdateMemberDto,
  UpdateOrganizationDto,
  UpdateRuleDto,
  UpdateSiteDto,
  UpdateSiteUrlDto,
} from './api.dto';

const editableRuleFields = [
  'description',
  'source',
  'resourceType',
  'urlMatch',
  'textMatch',
  'statusMatch',
  'firstPartyOnly',
  'minCount',
  'domCheck',
  'verdict',
  'incidentType',
  'isActive',
] as const;

const organizationSelect = {
  id: true,
  name: true,
  slug: true,
  isActive: true,
  maxUrlsPerSite: true,
  maxSitesPerCycle: true,
  checkIntervalMinutes: true,
  recheckDelayMinutes: true,
  failureThreshold: true,
  emailNotificationsEnabled: true,
  webhookNotificationsEnabled: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.OrganizationSelect;

const manualRunSelect = {
  id: true,
  organizationId: true,
  requestedByMembershipId: true,
  kind: true,
  status: true,
  siteIds: true,
  totalSites: true,
  completedSites: true,
  failedSites: true,
  totalPages: true,
  completedPages: true,
  failedPages: true,
  error: true,
  createdAt: true,
  startedAt: true,
  finishedAt: true,
} satisfies Prisma.ManualRunSelect;

@Injectable()
export class ApiService {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(QUEUE_INSPECT) private readonly inspectQueue: Queue,
  ) {}

  async dashboard(user: AuthenticatedUser) {
    const organizationId = user.organizationId;
    const [trackedSites, brokenSites, openIncidents, completedChecks, runningRuns, recentChecks] =
      await Promise.all([
        this.prisma.site.count({ where: { organizationId, monitoringEnabled: true } }),
        this.prisma.site.count({
          where: { organizationId, monitoringEnabled: true, currentState: SiteState.BROKEN },
        }),
        this.prisma.incident.count({
          where: { resolvedAt: null, site: { organizationId } },
        }),
        this.prisma.check.count({
          where: { verdict: { not: null }, site: { organizationId } },
        }),
        this.prisma.manualRun.count({
          where: { organizationId, status: { in: ['QUEUED', 'RUNNING'] } },
        }),
        this.prisma.check.findMany({
          where: { site: { organizationId } },
          orderBy: { startedAt: 'desc' },
          take: 10,
          include: { site: { select: { id: true, name: true, currentState: true } } },
        }),
      ]);
    return {
      indicators: { trackedSites, brokenSites, openIncidents, completedChecks, runningRuns },
      recentChecks,
    };
  }

  async exportOrganizationSiteHistoryCsv(user: AuthenticatedUser): Promise<string> {
    const snapshots = await this.prisma.siteCycleExport.findMany({
      where: { site: { organizationId: user.organizationId } },
      orderBy: [{ siteId: 'asc' }, { completedAt: 'asc' }, { id: 'asc' }],
      select: {
        siteId: true,
        siteName: true,
        siteState: true,
        completedAt: true,
        pages: true,
      },
    });
    return serializeSiteHistoryCsv(snapshots);
  }

  async listSites(user: AuthenticatedUser, query: SiteQueryDto) {
    const where: Prisma.SiteWhereInput = {
      organizationId: user.organizationId,
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' } },
              { url: { contains: query.q, mode: 'insensitive' } },
              { urls: { some: { url: { contains: query.q, mode: 'insensitive' } } } },
            ],
          }
        : {}),
      ...(query.state ? { currentState: query.state } : {}),
      ...(query.monitoringEnabled !== undefined
        ? { monitoringEnabled: query.monitoringEnabled === 'true' }
        : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.site.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.site.count({ where }),
    ]);
    return this.page(data, total, query);
  }

  async getSite(user: AuthenticatedUser, siteId: string) {
    const site = await this.prisma.site.findFirst({
      where: { id: siteId, organizationId: user.organizationId },
      include: {
        urls: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] },
        checks: { orderBy: { startedAt: 'desc' }, take: 10 },
        incidents: { orderBy: { openedAt: 'desc' }, take: 10 },
      },
    });
    if (!site) {
      throw new NotFoundException('Site introuvable.');
    }
    return site;
  }

  async createSite(user: AuthenticatedUser, dto: CreateSiteDto) {
    const extra = dto.urls ?? [];
    const keys = new Set([urlKey(dto.url)]);
    for (const page of extra) {
      this.assertSameHost(dto.url, page.url);
      if (keys.has(urlKey(page.url))) {
        throw new BadRequestException(`La page ${page.url} est en double.`);
      }
      keys.add(urlKey(page.url));
    }
    const limit = await this.maxUrlsPerSite(this.prisma, user.organizationId);
    this.assertBelowLimit(extra.length, limit);
    return this.prisma.site.create({
      data: {
        organizationId: user.organizationId,
        externalId: `api-${randomUUID()}`,
        name: dto.name,
        url: dto.url,
        clientName: dto.clientName,
        sourceStatus: 'manual',
        criticality: dto.criticality ?? 0,
        alertEmails: dto.alertEmails ?? [],
        urls: {
          create: [
            { url: dto.url, isPrimary: true, origin: 'MANUAL' },
            ...extra.map((page) => ({ url: page.url, label: page.label ?? null, origin: 'MANUAL' as const })),
          ],
        },
      },
      include: { urls: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] } },
    });
  }

  async listSiteUrls(user: AuthenticatedUser, siteId: string) {
    await this.requireSite(user.organizationId, siteId);
    return this.prisma.siteUrl.findMany({
      where: { siteId, organizationId: user.organizationId },
      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    });
  }

  async addSiteUrl(user: AuthenticatedUser, siteId: string, dto: SiteUrlInputDto) {
    return this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const site = await this.lockSite(tx, user.organizationId, siteId);
      this.assertSameHost(site.url, dto.url);
      const pages = await tx.siteUrl.findMany({
        where: { siteId, organizationId: user.organizationId },
        select: { url: true, monitoringEnabled: true },
      });
      const existing = pages.find((page) => urlKey(page.url) === urlKey(dto.url));
      if (existing) {
        throw new ConflictException(
          existing.monitoringEnabled
            ? 'Cette page est déjà surveillée pour ce site.'
            : 'Cette page existe déjà mais est désactivée : réactivez-la.',
        );
      }
      const active = pages.filter((page) => page.monitoringEnabled).length;
      this.assertBelowLimit(active, await this.maxUrlsPerSite(tx, user.organizationId));
      return tx.siteUrl.create({
        data: {
          siteId,
          organizationId: user.organizationId,
          url: dto.url,
          label: dto.label ?? null,
          origin: 'MANUAL',
        },
      });
    });
  }

  /**
   * Modifie le libellé ou l'activation d'une page. Une page secondaire modifiée
   * à la main passe en origine MANUAL : la synchronisation ne la touche plus.
   */
  async updateSiteUrl(
    user: AuthenticatedUser,
    siteId: string,
    siteUrlId: string,
    dto: UpdateSiteUrlDto,
  ) {
    return this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const site = await this.lockSite(tx, user.organizationId, siteId);
      const page = await tx.siteUrl.findFirst({
        where: { id: siteUrlId, siteId, organizationId: user.organizationId },
      });
      if (!page) {
        throw new NotFoundException('Page introuvable.');
      }
      const data: Prisma.SiteUrlUpdateInput = {};
      if (dto.label !== undefined) {
        data.label = dto.label;
      }
      let disabled = false;
      if (dto.monitoringEnabled === false && page.monitoringEnabled) {
        if (page.isPrimary) {
          throw new BadRequestException(
            'La page principale ne peut pas être désactivée : changez l’URL du site ou désactivez le site.',
          );
        }
        disabled = true;
      }
      if (dto.monitoringEnabled === true && !page.monitoringEnabled) {
        this.assertSameHost(site.url, page.url);
        const active = await tx.siteUrl.count({
          where: { siteId, organizationId: user.organizationId, monitoringEnabled: true },
        });
        this.assertBelowLimit(active, await this.maxUrlsPerSite(tx, user.organizationId));
        const now = new Date();
        Object.assign(data, {
          monitoringEnabled: true,
          currentState: 'UNKNOWN',
          stateSince: now,
          consecutiveFailures: 0,
          nextCheckAt: now,
        });
      }
      if (!page.isPrimary && (Object.keys(data).length > 0 || disabled)) {
        data.origin = 'MANUAL';
      }
      const updated = await tx.siteUrl.update({ where: { id: page.id }, data });
      if (disabled) {
        await disablePages(tx, [page.id]);
        await refreshSiteState(tx, siteId);
        return { ...updated, monitoringEnabled: false };
      }
      return updated;
    });
  }

  async deactivateSiteUrl(user: AuthenticatedUser, siteId: string, siteUrlId: string) {
    return this.updateSiteUrl(user, siteId, siteUrlId, { monitoringEnabled: false });
  }

  async updateSite(user: AuthenticatedUser, siteId: string, dto: UpdateSiteDto) {
    await this.requireSite(user.organizationId, siteId);
    return this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const site = await tx.site.update({
        where: { id: siteId, organizationId: user.organizationId },
        data: dto,
      });
      if (dto.url) {
        await syncPrimaryUrl(tx, {
          siteId,
          organizationId: user.organizationId,
          url: dto.url,
          origin: 'MANUAL',
        });
      }
      return site;
    });
  }

  async deactivateSite(user: AuthenticatedUser, siteId: string) {
    await this.requireSite(user.organizationId, siteId);
    return this.prisma.site.update({
      where: { id: siteId, organizationId: user.organizationId },
      data: { monitoringEnabled: false },
    });
  }

  async listChecks(user: AuthenticatedUser, query: CheckQueryDto) {
    const startedAt: Prisma.DateTimeFilter = {
      ...(query.from ? { gte: this.parseDate(query.from, 'from') } : {}),
      ...(query.to ? { lte: this.parseDate(query.to, 'to') } : {}),
    };
    const where: Prisma.CheckWhereInput = {
      site: {
        organizationId: user.organizationId,
        ...(query.siteId ? { id: query.siteId } : {}),
      },
      ...(query.verdict ? { verdict: query.verdict } : {}),
      ...(query.from || query.to ? { startedAt } : {}),
    };
    if (query.from && query.to && startedAt.gte && startedAt.lte && startedAt.gte > startedAt.lte) {
      throw new BadRequestException('Le filtre from doit précéder le filtre to.');
    }
    const [data, total] = await Promise.all([
      this.prisma.check.findMany({
        where,
        orderBy: [{ startedAt: 'desc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.pageSize,
        include: {
          site: { select: { id: true, name: true } },
          siteUrl: { select: { id: true, url: true, label: true } },
        },
      }),
      this.prisma.check.count({ where }),
    ]);
    return this.page(data, total, query);
  }

  async getCheck(user: AuthenticatedUser, checkId: string) {
    const check = await this.prisma.check.findFirst({
      where: { id: checkId, site: { organizationId: user.organizationId } },
      include: {
        site: { select: { id: true, name: true, organizationId: true } },
        siteUrl: { select: { id: true, url: true, label: true } },
      },
    });
    if (!check) {
      throw new NotFoundException('Contrôle introuvable.');
    }
    return check;
  }

  async listIncidents(user: AuthenticatedUser, query: IncidentQueryDto) {
    const where: Prisma.IncidentWhereInput = {
      site: {
        organizationId: user.organizationId,
        ...(query.siteId ? { id: query.siteId } : {}),
      },
      ...(query.type ? { type: query.type } : {}),
      ...(query.status === 'open' ? { resolvedAt: null } : {}),
      ...(query.status === 'resolved' ? { resolvedAt: { not: null } } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.incident.findMany({
        where,
        orderBy: [{ openedAt: 'desc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.pageSize,
        include: {
          site: { select: { id: true, name: true } },
          pages: {
            orderBy: { openedAt: 'asc' },
            select: {
              id: true,
              type: true,
              openedAt: true,
              resolvedAt: true,
              siteUrl: { select: { id: true, url: true, label: true } },
            },
          },
          firstCheck: { select: { id: true, startedAt: true, verdict: true, reason: true } },
          lastCheck: { select: { id: true, startedAt: true, verdict: true, reason: true } },
        },
      }),
      this.prisma.incident.count({ where }),
    ]);
    return this.page(data, total, query);
  }

  async getIncident(user: AuthenticatedUser, incidentId: string) {
    const incident = await this.prisma.incident.findFirst({
      where: { id: incidentId, site: { organizationId: user.organizationId } },
      include: {
        site: true,
        firstCheck: true,
        lastCheck: true,
        pages: {
          orderBy: { openedAt: 'asc' },
          include: { siteUrl: { select: { id: true, url: true, label: true } } },
        },
      },
    });
    if (!incident) {
      throw new NotFoundException('Incident introuvable.');
    }
    return incident;
  }

  async resolveIncident(user: AuthenticatedUser, incidentId: string) {
    const incident = await this.prisma.incident.findFirst({
      where: { id: incidentId, site: { organizationId: user.organizationId } },
      select: { id: true, resolvedAt: true },
    });
    if (!incident) {
      throw new NotFoundException('Incident introuvable.');
    }
    if (incident.resolvedAt) {
      throw new ConflictException('Cet incident est déjà résolu.');
    }
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const result = await tx.incident.updateMany({
        where: { id: incident.id, resolvedAt: null },
        // Clos à la main : pas de courriel « rétabli ».
        data: { resolvedAt: now, notifiedResolvedAt: now },
      });
      if (result.count > 0) {
        // Les pages encore touchées sont closes avec l'incident.
        await tx.incidentPage.updateMany({
          where: { incidentId: incident.id, resolvedAt: null },
          data: { resolvedAt: now },
        });
      }
      return result;
    });
    if (updated.count === 0) {
      throw new ConflictException('Cet incident a déjà été modifié.');
    }
    return this.getIncident(user, incidentId);
  }

  async listRules(user: AuthenticatedUser, query: RuleQueryDto) {
    const where: Prisma.ErrorRuleWhereInput = {
      organizationId: user.organizationId,
      ...(query.isActive !== undefined ? { isActive: query.isActive === 'true' } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.errorRule.findMany({
        where,
        orderBy: [{ ruleId: 'asc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.errorRule.count({ where }),
    ]);
    return this.page(data, total, query);
  }

  async getRule(user: AuthenticatedUser, ruleId: string) {
    const rule = await this.prisma.errorRule.findFirst({
      where: { id: ruleId, organizationId: user.organizationId },
    });
    if (!rule) {
      throw new NotFoundException('Règle introuvable.');
    }
    return rule;
  }

  async createRule(user: AuthenticatedUser, dto: CreateRuleDto) {
    const valid = errorRuleSchema.safeParse({ ...dto, id: dto.ruleId });
    if (!valid.success) {
      throw new BadRequestException(valid.error.issues.map((issue) => issue.message));
    }
    this.assertFastPatterns(valid.data);
    try {
      return await this.prisma.errorRule.create({
        data: {
          organizationId: user.organizationId,
          ruleId: valid.data.id,
          description: valid.data.description,
          source: valid.data.source,
          resourceType: valid.data.resourceType,
          urlMatch: valid.data.urlMatch,
          textMatch: valid.data.textMatch,
          statusMatch: valid.data.statusMatch,
          firstPartyOnly: valid.data.firstPartyOnly,
          minCount: valid.data.minCount,
          domCheck: valid.data.domCheck,
          verdict: valid.data.verdict,
          incidentType: valid.data.incidentType,
          isActive: dto.isActive ?? true,
        },
      });
    } catch (error) {
      this.throwOnDuplicate(error, 'Une règle avec cet identifiant existe déjà.');
      throw error;
    }
  }

  async updateRule(user: AuthenticatedUser, id: string, dto: UpdateRuleDto) {
    const existing = await this.getRule(user, id);
    const proposed = Object.fromEntries(
      editableRuleFields
        .filter((key) => dto[key] !== undefined)
        .map((key) => [key, dto[key]]),
    );
    const candidatePatch = Object.fromEntries(
      Object.entries(proposed).map(([key, value]) => [key, value === null ? undefined : value]),
    );
    const valid = errorRuleSchema.safeParse({
      id: existing.ruleId,
      description: existing.description,
      source: existing.source,
      resourceType: existing.resourceType ?? undefined,
      urlMatch: existing.urlMatch ?? undefined,
      textMatch: existing.textMatch ?? undefined,
      statusMatch: existing.statusMatch ?? undefined,
      firstPartyOnly: existing.firstPartyOnly ?? undefined,
      minCount: existing.minCount ?? undefined,
      domCheck: existing.domCheck ?? undefined,
      verdict: existing.verdict,
      incidentType: existing.incidentType ?? undefined,
      ...candidatePatch,
    });
    if (!valid.success) {
      throw new BadRequestException(valid.error.issues.map((issue) => issue.message));
    }
    this.assertFastPatterns(valid.data);
    return this.prisma.errorRule.update({
      where: { id, organizationId: user.organizationId },
      data: proposed,
    });
  }

  async deleteRule(user: AuthenticatedUser, id: string) {
    await this.getRule(user, id);
    await this.prisma.errorRule.delete({ where: { id, organizationId: user.organizationId } });
    return { deleted: true };
  }

  async getOrganization(user: AuthenticatedUser) {
    const organization = await this.prisma.organization.findUnique({
      where: { id: user.organizationId },
      select: organizationSelect,
    });
    if (!organization) {
      throw new NotFoundException('Organisation introuvable.');
    }
    return { ...organization, isDefault: organization.id === LEGACY_ORGANIZATION_ID };
  }

  async createOrganization(user: AuthenticatedUser, dto: CreateOrganizationDto) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const organization = await tx.organization.create({
          data: { name: dto.name, slug: dto.slug },
        });
        await tx.membership.create({
          data: {
            organizationId: organization.id,
            userId: user.userId,
            role: MembershipRole.OWNER,
          },
        });
        return organization;
      });
    } catch (error) {
      this.throwOnDuplicate(error, 'Ce nom court est déjà utilisé.');
      throw error;
    }
  }

  async updateOrganization(user: AuthenticatedUser, dto: UpdateOrganizationDto) {
    return this.prisma.organization.update({
      where: { id: user.organizationId },
      data: {
        name: dto.name,
        maxUrlsPerSite: dto.maxUrlsPerSite,
        maxSitesPerCycle: dto.maxSitesPerCycle,
        checkIntervalMinutes: dto.checkIntervalMinutes,
        recheckDelayMinutes: dto.recheckDelayMinutes,
        failureThreshold: dto.failureThreshold,
        emailNotificationsEnabled: dto.emailNotificationsEnabled,
        webhookNotificationsEnabled: dto.webhookNotificationsEnabled,
      },
      select: organizationSelect,
    });
  }

  async listMembers(user: AuthenticatedUser, query: PaginationDto) {
    const where = { organizationId: user.organizationId };
    const [data, total] = await Promise.all([
      this.prisma.membership.findMany({
        where,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.pageSize,
        select: {
          id: true,
          role: true,
          createdAt: true,
          user: { select: { id: true, email: true, isActive: true } },
        },
      }),
      this.prisma.membership.count({ where }),
    ]);
    const visible = canSeeOwnerEmail(user)
      ? data
      : data.map((member) =>
          member.role === MembershipRole.OWNER
            ? { ...member, user: { ...member.user, email: null } }
            : member,
        );
    return this.page(visible, total, query);
  }

  async addMember(user: AuthenticatedUser, dto: AddMemberDto) {
    const email = dto.email.trim().toLowerCase();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existingUser = await tx.user.findUnique({ where: { email } });
        let memberUser = existingUser;
        if (!memberUser) {
          if (!dto.password) {
            throw new BadRequestException(
              'Un mot de passe temporaire de 12 caractères minimum est requis pour ce nouveau compte.',
            );
          }
          memberUser = await tx.user.create({
            data: { email, passwordHash: await hashPassword(dto.password) },
          });
        }
        return tx.membership.create({
          data: {
            organizationId: user.organizationId,
            userId: memberUser.id,
            role: dto.role,
          },
          select: {
            id: true,
            role: true,
            createdAt: true,
            user: { select: { id: true, email: true, isActive: true } },
          },
        });
      });
    } catch (error) {
      this.throwOnDuplicate(error, 'Cette personne est déjà membre de l’organisation.');
      throw error;
    }
  }

  async updateMember(user: AuthenticatedUser, membershipId: string, dto: UpdateMemberDto) {
    const membership = await this.prisma.membership.findFirst({
      where: { id: membershipId, organizationId: user.organizationId },
    });
    if (!membership) {
      throw new NotFoundException('Membre introuvable.');
    }
    if (membership.role === MembershipRole.OWNER || dto.role === MembershipRole.OWNER) {
      throw new BadRequestException('Le rôle propriétaire ne peut pas être modifié ici.');
    }
    return this.prisma.membership.update({
      where: { id: membershipId, organizationId: user.organizationId },
      data: { role: dto.role },
      select: {
        id: true,
        role: true,
        createdAt: true,
        user: { select: { id: true, email: true, isActive: true } },
      },
    });
  }

  async removeMember(user: AuthenticatedUser, membershipId: string) {
    const membership = await this.prisma.membership.findFirst({
      where: { id: membershipId, organizationId: user.organizationId },
    });
    if (!membership) {
      throw new NotFoundException('Membre introuvable.');
    }
    if (membership.role === MembershipRole.OWNER) {
      throw new BadRequestException('Le propriétaire ne peut pas être retiré.');
    }
    await this.prisma.membership.delete({
      where: { id: membershipId, organizationId: user.organizationId },
    });
    return { deleted: true };
  }

  async createManualRun(
    user: AuthenticatedUser,
    siteIds: string[],
    idempotencyKey: string,
  ) {
    if (!/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) {
      throw new BadRequestException(
        'L’en-tête Idempotency-Key doit contenir 8 à 128 caractères autorisés.',
      );
    }
    if (siteIds.length === 0 || siteIds.length > 100) {
      throw new BadRequestException('Sélectionnez entre 1 et 100 sites.');
    }
    const uniqueSiteIds = [...new Set(siteIds)];
    if (uniqueSiteIds.length !== siteIds.length) {
      throw new BadRequestException('La sélection contient des sites en double.');
    }
    const sites = await this.prisma.site.findMany({
      where: {
        id: { in: uniqueSiteIds },
        organizationId: user.organizationId,
        monitoringEnabled: true,
      },
      select: {
        id: true,
        name: true,
        organizationId: true,
        urls: {
          where: { monitoringEnabled: true },
          select: { id: true },
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        },
      },
    });
    if (sites.length !== uniqueSiteIds.length) {
      throw new NotFoundException('Un ou plusieurs sites sont introuvables ou désactivés.');
    }
    const withoutPages = sites.find((site) => site.urls.length === 0);
    if (withoutPages) {
      throw new BadRequestException(`Le site « ${withoutPages.name} » n’a aucune page active.`);
    }
    const pages = sites.flatMap((site) =>
      site.urls.map((page) => ({ id: page.id, siteId: site.id, organizationId: site.organizationId })),
    );

    const sameKeyRun = await this.prisma.manualRun.findFirst({
      where: { organizationId: user.organizationId, idempotencyKey },
      select: manualRunSelect,
    });
    if (sameKeyRun) {
      if (!this.sameSiteSelection(sameKeyRun.siteIds, uniqueSiteIds)) {
        throw new ConflictException(
          'Cette clé Idempotency-Key a déjà été utilisée pour une autre sélection.',
        );
      }
      return { run: sameKeyRun, alreadyInProgress: sameKeyRun.status === 'QUEUED' || sameKeyRun.status === 'RUNNING' };
    }

    const existingRun = await this.prisma.manualRun.findFirst({
      where: {
        organizationId: user.organizationId,
        status: { in: ['QUEUED', 'RUNNING'] },
        siteIds: { hasSome: uniqueSiteIds },
      },
      select: manualRunSelect,
    });
    if (existingRun) {
      return { run: existingRun, alreadyInProgress: true };
    }

    let run: Prisma.ManualRunGetPayload<{ select: typeof manualRunSelect }>;
    try {
      run = await this.prisma.manualRun.create({
        data: {
          organizationId: user.organizationId,
          requestedByMembershipId: user.membershipId,
          kind: uniqueSiteIds.length === 1 ? 'SITE' : 'BATCH',
          idempotencyKey,
          siteIds: uniqueSiteIds,
          totalSites: uniqueSiteIds.length,
          totalPages: pages.length,
        },
        select: manualRunSelect,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const concurrentRun = await this.prisma.manualRun.findFirst({
          where: { organizationId: user.organizationId, idempotencyKey },
          select: manualRunSelect,
        });
        if (concurrentRun && this.sameSiteSelection(concurrentRun.siteIds, uniqueSiteIds)) {
          return {
            run: concurrentRun,
            alreadyInProgress:
              concurrentRun.status === 'QUEUED' || concurrentRun.status === 'RUNNING',
          };
        }
        throw new ConflictException('Cette clé Idempotency-Key est déjà utilisée.');
      }
      throw error;
    }
    try {
      await this.inspectQueue.addBulk(
        pages.map((page) => ({
          name: 'inspect-url',
          data: {
            siteUrlId: page.id,
            siteId: page.siteId,
            organizationId: page.organizationId,
            manualRunId: run.id,
          },
          opts: { ...defaultJobOptions, jobId: `manual-${run.id}-${page.id}` },
        })),
      );
    } catch {
      await this.prisma.manualRun.update({
        where: { id: run.id, organizationId: user.organizationId },
        data: { status: 'FAILED', error: 'La file de contrôles est indisponible.', finishedAt: new Date() },
      });
      throw new ServiceUnavailableException('Impossible de placer le contrôle dans la file.');
    }
    return { run, alreadyInProgress: false };
  }

  async listManualRuns(user: AuthenticatedUser, query: ManualRunQueryDto) {
    const where: Prisma.ManualRunWhereInput = {
      organizationId: user.organizationId,
      ...(query.status ? { status: query.status as Prisma.EnumManualRunStatusFilter['equals'] } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.manualRun.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.pageSize,
        select: manualRunSelect,
      }),
      this.prisma.manualRun.count({ where }),
    ]);
    return this.page(data, total, query);
  }

  async getManualRun(user: AuthenticatedUser, id: string) {
    const run = await this.prisma.manualRun.findFirst({
      where: { id, organizationId: user.organizationId },
      select: manualRunSelect,
    });
    if (!run) {
      throw new NotFoundException('Exécution introuvable.');
    }
    return run;
  }

  /** Verrouille le site de l'organisation pour sérialiser les ajouts de pages. */
  private async lockSite(tx: Prisma.TransactionClient, organizationId: string, siteId: string) {
    await tx.$queryRaw`SELECT "id" FROM "Site" WHERE "id" = ${siteId} AND "organizationId" = ${organizationId} FOR UPDATE`;
    const site = await tx.site.findFirst({
      where: { id: siteId, organizationId },
      select: { id: true, url: true },
    });
    if (!site) {
      throw new NotFoundException('Site introuvable.');
    }
    return site;
  }

  private async maxUrlsPerSite(
    db: Pick<Prisma.TransactionClient, 'organization'>,
    organizationId: string,
  ): Promise<number> {
    const organization = await db.organization.findUnique({
      where: { id: organizationId },
      select: { maxUrlsPerSite: true },
    });
    if (!organization) {
      throw new NotFoundException('Organisation introuvable.');
    }
    return organization.maxUrlsPerSite;
  }

  /** Une expression trop lente ralentirait les contrôles de toutes les organisations. */
  private assertFastPatterns(rule: {
    urlMatch?: string;
    textMatch?: string;
    statusMatch?: string;
  }): void {
    for (const pattern of [rule.urlMatch, rule.textMatch, rule.statusMatch]) {
      if (pattern && isPatternTooSlow(pattern)) {
        throw new BadRequestException(
          'Cette expression est trop lente à évaluer. Simplifiez les répétitions imbriquées.',
        );
      }
    }
  }

  private assertSameHost(primaryUrl: string, url: string): void {
    if (!sameHost(primaryUrl, url)) {
      const host = new URL(primaryUrl).host;
      throw new BadRequestException(`La page ${url} doit être sur le même domaine que le site (${host}).`);
    }
  }

  /** `active` = pages actives déjà présentes, hors page à ajouter. */
  private assertBelowLimit(active: number, limit: number): void {
    if (active + 1 > limit) {
      throw new BadRequestException(`Limite de ${limit} pages actives atteinte pour ce site.`);
    }
  }

  private async requireSite(organizationId: string, siteId: string): Promise<void> {
    const site = await this.prisma.site.findFirst({
      where: { id: siteId, organizationId },
      select: { id: true },
    });
    if (!site) {
      throw new NotFoundException('Site introuvable.');
    }
  }

  private parseDate(value: string, field: string): Date {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`Le filtre ${field} doit être une date valide.`);
    }
    return parsed;
  }

  private page<T>(data: T[], total: number, query: PaginationDto) {
    return {
      data,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
    };
  }

  private sameSiteSelection(left: string[], right: string[]): boolean {
    return left.length === right.length && left.every((siteId) => right.includes(siteId));
  }

  private throwOnDuplicate(error: unknown, message: string): void {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException(message);
    }
  }
}
