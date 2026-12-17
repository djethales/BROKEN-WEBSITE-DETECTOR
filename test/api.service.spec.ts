jest.mock('@nestjs/common', () => {
  class MockHttpException extends Error {}
  return {
    BadRequestException: class extends MockHttpException {},
    ConflictException: class extends MockHttpException {},
    Global: () => (target: object) => target,
    Inject: () => () => undefined,
    Injectable: () => (target: object) => target,
    Module: () => (target: object) => target,
    NotFoundException: class extends MockHttpException {},
    ServiceUnavailableException: class extends MockHttpException {},
  };
});

jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => undefined,
}));

jest.mock('../src/prisma/prisma.module', () => ({
  PrismaService: class {},
}));

import 'reflect-metadata';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ApiService } from '../src/api/api.service';
import type { AuthenticatedUser } from '../src/auth/auth.types';
import type { SiteQueryDto } from '../src/api/api.dto';
import type { PrismaService } from '../src/prisma/prisma.module';
import type { Queue } from 'bullmq';

const user: AuthenticatedUser = {
  userId: 'user-a',
  email: 'admin@example.test',
  membershipId: 'membership-a',
  organizationId: 'org-a',
  organizationName: 'Organisation A',
  role: 'OWNER',
  isPlatformOwner: false,
  sessionId: 'session-a',
};

describe('ApiService tenant boundaries', () => {
  it('hides the owner address from admins, except in the default organization', async () => {
    const rows = ['OWNER', 'ADMIN'].map((role) => ({
      id: role,
      role,
      user: { id: role, email: `${role}@example.test`, isActive: true },
    }));
    const service = new ApiService(
      {
        membership: {
          findMany: jest.fn().mockResolvedValue(rows),
          count: jest.fn().mockResolvedValue(2),
        },
      } as unknown as PrismaService,
      {} as Queue,
    );
    const emails = async (change: Partial<AuthenticatedUser>) =>
      (
        await service.listMembers({ ...user, ...change }, { page: 1, pageSize: 20, skip: 0 } as never)
      ).data.map((member) => member.user.email);
    const all = ['OWNER@example.test', 'ADMIN@example.test'];
    await expect(emails({ role: 'ADMIN' })).resolves.toEqual([null, 'ADMIN@example.test']);
    await expect(emails({ role: 'OWNER' })).resolves.toEqual(all);
    await expect(
      emails({ role: 'ADMIN', organizationId: 'legacy-default' }),
    ).resolves.toEqual(all);
  });

  it('exports only the current organization history as CSV', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        siteId: 'site-a',
        siteName: 'Site A',
        siteState: 'BROKEN',
        completedAt: new Date('2026-12-14T10:00:00.000Z'),
        pages: [
          {
            siteUrlId: 'url-a',
            url: 'https://example.com/',
            label: null,
            pageState: 'BROKEN',
            checkId: 'check-a',
            checkedAt: '2026-12-14T10:00:00.000Z',
            verdict: 'BROKEN',
            incidentType: 'HTTP_ERROR',
            reason: 'HTTP 500',
            durationMs: 1200,
          },
        ],
      },
    ]);
    const service = new ApiService(
      { siteCycleExport: { findMany } } as unknown as PrismaService,
      {} as Queue,
    );

    const csv = await service.exportOrganizationSiteHistoryCsv(user);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { site: { organizationId: 'org-a' } },
      }),
    );
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"site-a";"Site A";"BROKEN"');
  });

  it('scopes site lists and counts to the session organization', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const prisma = {
      site: { findMany, count },
    } as unknown as PrismaService;
    const service = new ApiService(prisma, {} as Queue);
    const query = { page: 1, pageSize: 25, skip: 0 } as SiteQueryDto;

    await service.listSites(user, query);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { organizationId: 'org-a' } }),
    );
    expect(count).toHaveBeenCalledWith({ where: { organizationId: 'org-a' } });
  });

  it('hides a site id that belongs to another organization', async () => {
    const prisma = {
      site: { findFirst: jest.fn().mockResolvedValue(null) },
    } as unknown as PrismaService;
    const service = new ApiService(prisma, {} as Queue);

    await expect(service.getSite(user, 'guessed-site-id')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.site.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'guessed-site-id', organizationId: 'org-a' },
      }),
    );
  });

  it('queues a manual inspection with the server-validated tenant id', async () => {
    const run = {
      id: 'run-a',
      organizationId: 'org-a',
      status: 'QUEUED',
      siteIds: ['site-a'],
    };
    const prisma = {
      site: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'site-a', name: 'Site A', organizationId: 'org-a', urls: [{ id: 'page-a' }, { id: 'page-b' }] },
        ]),
      },
      manualRun: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue(run),
      },
    } as unknown as PrismaService;
    const addBulk = jest.fn().mockResolvedValue([]);
    const service = new ApiService(prisma, { addBulk } as unknown as Queue);

    await expect(service.createManualRun(user, ['site-a'], 'request-123')).resolves.toMatchObject({
      run,
      alreadyInProgress: false,
    });
    expect(prisma.manualRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ totalSites: 1, totalPages: 2 }),
      }),
    );
    expect(addBulk).toHaveBeenCalledWith([
      expect.objectContaining({
        name: 'inspect-url',
        data: { siteUrlId: 'page-a', siteId: 'site-a', organizationId: 'org-a', manualRunId: 'run-a' },
      }),
      expect.objectContaining({
        name: 'inspect-url',
        data: { siteUrlId: 'page-b', siteId: 'site-a', organizationId: 'org-a', manualRunId: 'run-a' },
      }),
    ]);
  });

  it('refuses a manual run for a site without active page', async () => {
    const addBulk = jest.fn();
    const prisma = {
      site: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'site-a', name: 'Site A', organizationId: 'org-a', urls: [] },
        ]),
      },
    } as unknown as PrismaService;
    const service = new ApiService(prisma, { addBulk } as unknown as Queue);

    await expect(service.createManualRun(user, ['site-a'], 'request-789')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(addBulk).not.toHaveBeenCalled();
  });

  it('does not enqueue a site outside the current tenant', async () => {
    const addBulk = jest.fn();
    const prisma = {
      site: { findMany: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;
    const service = new ApiService(prisma, { addBulk } as unknown as Queue);

    await expect(
      service.createManualRun(user, ['site-from-org-b'], 'request-456'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(addBulk).not.toHaveBeenCalled();
  });

  it('returns an existing run for a repeated idempotency key', async () => {
    const run = {
      id: 'run-existing',
      organizationId: 'org-a',
      status: 'QUEUED',
      siteIds: ['site-a'],
    };
    const create = jest.fn();
    const addBulk = jest.fn();
    const prisma = {
      site: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'site-a', name: 'Site A', organizationId: 'org-a', urls: [{ id: 'page-a' }, { id: 'page-b' }] },
        ]),
      },
      manualRun: {
        findFirst: jest.fn().mockResolvedValue(run),
        create,
      },
    } as unknown as PrismaService;
    const service = new ApiService(prisma, { addBulk } as unknown as Queue);

    await expect(
      service.createManualRun(user, ['site-a'], 'request-123'),
    ).resolves.toMatchObject({ run, alreadyInProgress: true });
    expect(create).not.toHaveBeenCalled();
    expect(addBulk).not.toHaveBeenCalled();
  });
});
