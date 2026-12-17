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
jest.mock('@nestjs/bullmq', () => ({ InjectQueue: () => () => undefined }));
jest.mock('../src/prisma/prisma.module', () => ({ PrismaService: class {} }));

import 'reflect-metadata';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ApiService } from '../src/api/api.service';
import type { AuthenticatedUser } from '../src/auth/auth.types';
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

interface FakePage {
  id: string;
  url: string;
  isPrimary: boolean;
  monitoringEnabled: boolean;
  origin: 'SYNC' | 'MANUAL';
}

function setup(options: { site?: { id: string; url: string } | null; pages?: FakePage[]; limit?: number }) {
  const pages = options.pages ?? [];
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    site: {
      findFirst: jest.fn().mockResolvedValue(
        options.site === undefined ? { id: 'site-a', url: 'https://www.ex.com/' } : options.site,
      ),
      findUnique: jest.fn().mockResolvedValue({ currentState: 'HEALTHY', stateReason: null }),
      update: jest.fn().mockResolvedValue({}),
    },
    siteUrl: {
      findMany: jest.fn().mockResolvedValue(pages),
      findFirst: jest.fn(async ({ where }: { where: { id: string } }) =>
        pages.find((page) => page.id === where.id) ?? null,
      ),
      count: jest.fn().mockResolvedValue(pages.filter((page) => page.monitoringEnabled).length),
      create: jest.fn(async ({ data }: { data: object }) => ({ id: 'new-page', ...data })),
      update: jest.fn(async ({ data }: { data: object }) => ({ id: 'updated', ...data })),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    incidentPage: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    organization: {
      findUnique: jest.fn().mockResolvedValue({ maxUrlsPerSite: options.limit ?? 10 }),
    },
  };
  const prisma = {
    ...tx,
    $transaction: jest.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
  } as unknown as PrismaService;
  return { service: new ApiService(prisma, {} as Queue), tx };
}

const home: FakePage = { id: 'home', url: 'https://www.ex.com/', isPrimary: true, monitoringEnabled: true, origin: 'SYNC' };
const contact: FakePage = {
  id: 'contact',
  url: 'https://www.ex.com/contact',
  isPrimary: false,
  monitoringEnabled: true,
  origin: 'SYNC',
};

describe('ApiService pages de site', () => {
  it('adds a manual page on the same host, scoped to the session organization', async () => {
    const { service, tx } = setup({ pages: [home] });

    await expect(
      service.addSiteUrl(user, 'site-a', { url: 'https://www.ex.com/qui-sommes', label: 'Qui sommes-nous' }),
    ).resolves.toMatchObject({ url: 'https://www.ex.com/qui-sommes', origin: 'MANUAL' });
    expect(tx.site.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'site-a', organizationId: 'org-a' } }),
    );
    expect(tx.siteUrl.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ siteId: 'site-a', organizationId: 'org-a' }),
    });
  });

  it('hides a site of another organization', async () => {
    const { service, tx } = setup({ site: null });

    await expect(
      service.addSiteUrl(user, 'site-org-b', { url: 'https://www.ex.com/x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.siteUrl.create).not.toHaveBeenCalled();
  });

  it.each(['https://ex.com/contact', 'https://shop.ex.com/'])('refuses %s (other host)', async (url) => {
    const { service, tx } = setup({ pages: [home] });

    await expect(service.addSiteUrl(user, 'site-a', { url })).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.siteUrl.create).not.toHaveBeenCalled();
  });

  it('refuses a new page beyond the organization limit', async () => {
    const { service, tx } = setup({ pages: [home, contact], limit: 2 });

    await expect(
      service.addSiteUrl(user, 'site-a', { url: 'https://www.ex.com/nouvelle' }),
    ).rejects.toThrow('Limite de 2 pages actives atteinte pour ce site.');
    expect(tx.siteUrl.create).not.toHaveBeenCalled();
  });

  it('refuses a duplicate page', async () => {
    const { service } = setup({ pages: [home, contact] });

    await expect(
      service.addSiteUrl(user, 'site-a', { url: 'https://WWW.ex.com/contact' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses to deactivate the primary page', async () => {
    const { service, tx } = setup({ pages: [home] });

    await expect(service.deactivateSiteUrl(user, 'site-a', 'home')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(tx.siteUrl.update).not.toHaveBeenCalled();
  });

  it('deactivates a synced page, takes it over as MANUAL and closes its incident entry', async () => {
    const { service, tx } = setup({ pages: [home, contact] });

    await expect(service.deactivateSiteUrl(user, 'site-a', 'contact')).resolves.toMatchObject({
      monitoringEnabled: false,
      origin: 'MANUAL',
    });
    expect(tx.siteUrl.findFirst).toHaveBeenCalledWith({
      where: { id: 'contact', siteId: 'site-a', organizationId: 'org-a' },
    });
    expect(tx.siteUrl.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['contact'] } },
      data: { monitoringEnabled: false },
    });
    expect(tx.incidentPage.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { siteUrlId: { in: ['contact'] }, resolvedAt: null } }),
    );
  });

  it('reactivates a page only within the limit', async () => {
    const disabled = { ...contact, monitoringEnabled: false };
    const { service } = setup({ pages: [home, disabled], limit: 1 });

    await expect(
      service.updateSiteUrl(user, 'site-a', 'contact', { monitoringEnabled: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('creates a site with its extra pages, within the limit', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'site-new' });
    const prisma = {
      organization: { findUnique: jest.fn().mockResolvedValue({ maxUrlsPerSite: 3 }) },
      site: { create },
    } as unknown as PrismaService;
    const service = new ApiService(prisma, {} as Queue);

    await service.createSite(user, {
      name: 'Ex',
      url: 'https://www.ex.com/',
      urls: [{ url: 'https://www.ex.com/contact', label: 'Contact' }],
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          organizationId: 'org-a',
          urls: {
            create: [
              { url: 'https://www.ex.com/', isPrimary: true, origin: 'MANUAL' },
              { url: 'https://www.ex.com/contact', label: 'Contact', origin: 'MANUAL' },
            ],
          },
        }),
      }),
    );

    await expect(
      service.createSite(user, {
        name: 'Ex',
        url: 'https://www.ex.com/',
        urls: ['a', 'b', 'c'].map((path) => ({ url: `https://www.ex.com/${path}` })),
      }),
    ).rejects.toThrow('Limite de 3 pages actives atteinte pour ce site.');
  });

  it('updates monitoring settings for the session organization only', async () => {
    const update = jest.fn().mockResolvedValue({});
    const service = new ApiService({ organization: { update } } as unknown as PrismaService, {} as Queue);

    await service.updateOrganization(user, {
      maxUrlsPerSite: 5,
      maxSitesPerCycle: 20,
      checkIntervalMinutes: 45,
      recheckDelayMinutes: 3,
      failureThreshold: 4,
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'org-a' },
        data: {
          name: undefined,
          maxUrlsPerSite: 5,
          maxSitesPerCycle: 20,
          checkIntervalMinutes: 45,
          recheckDelayMinutes: 3,
          failureThreshold: 4,
        },
      }),
    );
  });
});
