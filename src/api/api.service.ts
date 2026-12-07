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
import { PrismaService } from '../prisma/prisma.module';
import { AuthenticatedUser } from '../auth/auth.types';
import { hashPassword } from '../auth/password';
import { errorRuleSchema } from '../rules/rules.schema';
import { defaultJobOptions, QUEUE_INSPECT } from '../queues/queues';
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
  UpdateMemberDto,
  UpdateOrganizationDto,
  UpdateRuleDto,
  UpdateSiteDto,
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

  async listSites(user: AuthenticatedUser, query: SiteQueryDto) {
    const where: Prisma.SiteWhereInput = {
      organizationId: user.organizationId,
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' } },
              { url: { contains: query.q, mode: 'insensitive' } },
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
      },
    });
  }

  async updateSite(user: AuthenticatedUser, siteId: string, dto: UpdateSiteDto) {
    await this.requireSite(user.organizationId, siteId);
    return this.prisma.site.update({
      where: { id: siteId, organizationId: user.organizationId },
      data: dto,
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
        include: { site: { select: { id: true, name: true } } },
      }),
      this.prisma.check.count({ where }),
    ]);
    return this.page(data, total, query);
  }

  async getCheck(user: AuthenticatedUser, checkId: string) {
    const check = await this.prisma.check.findFirst({
      where: { id: checkId, site: { organizationId: user.organizationId } },
      include: { site: { select: { id: true, name: true, organizationId: true } } },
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
      include: { site: true, firstCheck: true, lastCheck: true },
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
    const updated = await this.prisma.incident.updateMany({
      where: { id: incident.id, resolvedAt: null },
      data: { resolvedAt: new Date() },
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
      select: { id: true, name: true, slug: true, isActive: true, createdAt: true, updatedAt: true },
    });
    if (!organization) {
      throw new NotFoundException('Organisation introuvable.');
    }
    return organization;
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
      data: { name: dto.name },
      select: { id: true, name: true, slug: true, isActive: true, createdAt: true, updatedAt: true },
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
    return this.page(data, total, query);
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
      select: { id: true, organizationId: true },
    });
    if (sites.length !== uniqueSiteIds.length) {
      throw new NotFoundException('Un ou plusieurs sites sont introuvables ou désactivés.');
    }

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
        sites.map((site) => ({
          name: 'inspect-site',
          data: { siteId: site.id, organizationId: site.organizationId, manualRunId: run.id },
          opts: { ...defaultJobOptions, jobId: `manual-${run.id}-${site.id}` },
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
