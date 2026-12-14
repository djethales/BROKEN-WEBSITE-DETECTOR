jest.mock('@nestjs/common', () => ({
  Global: () => (target: object) => target,
  Inject: () => () => undefined,
  Injectable: () => (target: object) => target,
  Module: () => (target: object) => target,
  Logger: class {
    log(): void {}
    error(): void {}
  },
}));
jest.mock('@nestjs/bullmq', () => ({ InjectQueue: () => () => undefined }));
jest.mock('../src/prisma/prisma.module', () => ({ PrismaService: class {} }));
jest.mock('../src/redis/redis.module', () => ({ REDIS: Symbol('REDIS') }));
jest.mock('../src/config/env', () => ({ ENV: Symbol('ENV') }));

import 'reflect-metadata';
import { StateMachineService } from '../src/orchestrator/state-machine.service';
const since = new Date('2026-01-01T00:00:00Z');

function page(id: string, currentState: string) {
  return {
    id,
    siteId: 'site-a',
    organizationId: 'org-a',
    monitoringEnabled: true,
    currentState,
    consecutiveFailures: 0,
    stateSince: since,
    stateReason: null,
    nextCheckAt: since,
  };
}

function setup(input: {
  verdict: 'BROKEN' | 'HEALTHY';
  page: ReturnType<typeof page>;
  siteState: string;
  open: null | { id: string; pages: Array<{ id: string; siteUrlId: string }> };
  pagesAfter: Array<{ currentState: string; stateReason: string | null }>;
  organizationSettings?: {
    failureThreshold: number;
    recheckDelayMinutes: number;
    checkIntervalMinutes: number;
  };
}) {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    organization: {
      findUnique: jest.fn().mockResolvedValue(
        input.organizationSettings ?? {
          failureThreshold: 1,
          recheckDelayMinutes: 2,
          checkIntervalMinutes: 15,
        },
      ),
    },
    site: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'site-a',
        organizationId: 'org-a',
        monitoringEnabled: true,
        currentState: input.siteState,
        stateSince: since,
        nextCheckAt: since,
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    siteUrl: {
      findFirst: jest.fn().mockResolvedValue(input.page),
      update: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue(
        input.pagesAfter.map((item) => ({ ...item, consecutiveFailures: 0, nextCheckAt: since })),
      ),
    },
    incident: {
      findFirst: jest.fn().mockResolvedValue(input.open),
      create: jest.fn().mockResolvedValue({ id: 'incident-new' }),
      update: jest.fn().mockResolvedValue({}),
    },
    incidentPage: {
      upsert: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const prisma = {
    check: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'check-1',
        siteId: 'site-a',
        siteUrlId: input.page.id,
        verdict: input.verdict,
        incidentType: input.verdict === 'BROKEN' ? 'HTTP_ERROR' : null,
        reason: input.verdict === 'BROKEN' ? 'HTTP 500' : null,
        startedAt: new Date(),
      }),
    },
    $transaction: jest.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  const redis = { publish: jest.fn().mockResolvedValue(1) };
  const notifyQueue = { add: jest.fn().mockResolvedValue({}) };
  const service = new StateMachineService(prisma as never, redis as never, notifyQueue as never);
  return { service, tx, notifyQueue };
}

describe('StateMachineService (incident unique par site)', () => {
  it('opens the site incident and notifies for the first broken page', async () => {
    const { service, tx, notifyQueue } = setup({
      verdict: 'BROKEN',
      page: page('home', 'HEALTHY'),
      siteState: 'HEALTHY',
      open: null,
      pagesAfter: [{ currentState: 'BROKEN', stateReason: 'HTTP 500' }],
    });

    await service.apply('check-1');

    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(tx.incident.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        siteId: 'site-a',
        pages: { create: expect.objectContaining({ siteUrlId: 'home', type: 'HTTP_ERROR' }) },
      }),
    });
    expect(tx.site.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ currentState: 'BROKEN' }) }),
    );
    expect(notifyQueue.add).toHaveBeenCalledWith(
      'notify',
      { incidentId: 'incident-new', kind: 'open' },
      expect.anything(),
    );
  });

  it('adds a second broken page to the open incident without notification', async () => {
    const { service, tx, notifyQueue } = setup({
      verdict: 'BROKEN',
      page: page('contact', 'HEALTHY'),
      siteState: 'BROKEN',
      open: { id: 'incident-1', pages: [{ id: 'entry-home', siteUrlId: 'home' }] },
      pagesAfter: [
        { currentState: 'BROKEN', stateReason: 'HTTP 500' },
        { currentState: 'BROKEN', stateReason: 'HTTP 500' },
      ],
    });

    await service.apply('check-1');

    expect(tx.incident.create).not.toHaveBeenCalled();
    expect(tx.incidentPage.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { incidentId_siteUrlId: { incidentId: 'incident-1', siteUrlId: 'contact' } },
      }),
    );
    expect(notifyQueue.add).not.toHaveBeenCalled();
  });

  it('keeps the incident open while another page is still broken', async () => {
    const { service, tx, notifyQueue } = setup({
      verdict: 'HEALTHY',
      page: page('contact', 'BROKEN'),
      siteState: 'BROKEN',
      open: {
        id: 'incident-1',
        pages: [
          { id: 'entry-home', siteUrlId: 'home' },
          { id: 'entry-contact', siteUrlId: 'contact' },
        ],
      },
      pagesAfter: [
        { currentState: 'BROKEN', stateReason: 'HTTP 500' },
        { currentState: 'HEALTHY', stateReason: null },
      ],
    });

    await service.apply('check-1');

    expect(tx.incidentPage.update).toHaveBeenCalledWith({
      where: { id: 'entry-contact' },
      data: expect.objectContaining({ resolvedAt: expect.any(Date) }),
    });
    expect(tx.incident.update).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ resolvedAt: expect.any(Date) }) }),
    );
    expect(notifyQueue.add).not.toHaveBeenCalled();
  });

  it('resolves the incident and notifies when the last broken page recovers', async () => {
    const { service, tx, notifyQueue } = setup({
      verdict: 'HEALTHY',
      page: page('home', 'BROKEN'),
      siteState: 'BROKEN',
      open: { id: 'incident-1', pages: [{ id: 'entry-home', siteUrlId: 'home' }] },
      pagesAfter: [
        { currentState: 'HEALTHY', stateReason: null },
        { currentState: 'HEALTHY', stateReason: null },
      ],
    });

    await service.apply('check-1');

    expect(tx.incident.update).toHaveBeenCalledWith({
      where: { id: 'incident-1' },
      data: expect.objectContaining({ resolvedAt: expect.any(Date) }),
    });
    expect(tx.site.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ currentState: 'HEALTHY' }) }),
    );
    expect(notifyQueue.add).toHaveBeenCalledWith(
      'notify',
      { incidentId: 'incident-1', kind: 'resolve' },
      expect.anything(),
    );
  });

  it('uses the organization retry delay and failure threshold', async () => {
    const { service, tx } = setup({
      verdict: 'BROKEN',
      page: { ...page('home', 'HEALTHY'), consecutiveFailures: 0 },
      siteState: 'HEALTHY',
      open: null,
      pagesAfter: [{ currentState: 'HEALTHY', stateReason: 'HTTP 500' }],
      organizationSettings: {
        failureThreshold: 3,
        recheckDelayMinutes: 7,
        checkIntervalMinutes: 42,
      },
    });
    const before = Date.now();

    await service.apply('check-1');

    const nextCheckAt = tx.siteUrl.update.mock.calls[0][0].data.nextCheckAt as Date;
    expect(nextCheckAt.getTime()).toBeGreaterThanOrEqual(before + 7 * 60_000);
    expect(nextCheckAt.getTime()).toBeLessThan(before + 7 * 60_000 + 5_000);
    expect(tx.siteUrl.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ consecutiveFailures: 1, currentState: 'HEALTHY' }),
      }),
    );
    expect(tx.incident.create).not.toHaveBeenCalled();
  });

  it('uses the organization normal check interval after a healthy result', async () => {
    const { service, tx } = setup({
      verdict: 'HEALTHY',
      page: page('home', 'HEALTHY'),
      siteState: 'HEALTHY',
      open: null,
      pagesAfter: [{ currentState: 'HEALTHY', stateReason: null }],
      organizationSettings: {
        failureThreshold: 3,
        recheckDelayMinutes: 7,
        checkIntervalMinutes: 42,
      },
    });
    const before = Date.now();

    await service.apply('check-1');

    const nextCheckAt = tx.siteUrl.update.mock.calls[0][0].data.nextCheckAt as Date;
    expect(nextCheckAt.getTime()).toBeGreaterThanOrEqual(before + 42 * 60_000);
    expect(nextCheckAt.getTime()).toBeLessThan(before + 42 * 60_000 + 5_000);
  });
});
