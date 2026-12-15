jest.mock('@nestjs/common', () => ({
  Inject: () => () => undefined,
  Injectable: () => (target: object) => target,
  Logger: class {
    log(): void {}
    error(): void {}
  },
}));
jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => undefined,
  Processor: () => (target: object) => target,
  WorkerHost: class {},
}));
jest.mock('../src/config/env', () => ({
  ENV: Symbol('ENV'),
  getEnv: () => ({ INSPECT_CONCURRENCY: 1 }),
}));
jest.mock('../src/prisma/prisma.module', () => ({ PrismaService: class {} }));
jest.mock('../src/mail/mail.module', () => ({ MailService: class {} }));
jest.mock('../src/agents/collector/collector.service', () => ({ CollectorService: class {} }));
jest.mock('../src/agents/inspector/inspector.service', () => ({ InspectorService: class {} }));
jest.mock('../src/orchestrator/state-machine.service', () => ({ StateMachineService: class {} }));
jest.mock('../src/rules/rules.service', () => ({ RulesService: class {} }));

import { completeCyclePage, MAX_STORED_CYCLES } from '../src/webhooks/notification-cycle';
import { dispatchDuePages, isCyclePageQueued } from '../src/workers/dispatch-due-sites';
import { NotificationCycleService } from '../src/workers/notification-cycles.service';
import { InspectionProcessor, NotificationProcessor } from '../src/workers/processors';

const startedAt = new Date('2026-12-15T10:00:00.000Z');
const during = new Date('2026-12-15T10:01:00.000Z');
const before = new Date('2026-12-15T09:00:00.000Z');

describe('completeCyclePage', () => {
  const cycle = {
    organizationId: 'org-a',
    startedAt,
    finishedAt: null as Date | null,
    pageIds: ['p1', 'p2'],
    pendingPageIds: ['p1', 'p2'],
  };
  const site = {
    id: 's1',
    name: 'Site',
    url: 'https://a.fr/',
    clientName: null,
    currentState: 'BROKEN',
    stateReason: 'HTTP 500',
  };
  const createTx = (current: typeof cycle | null) => ({
    $queryRaw: jest.fn(),
    notificationCycle: {
      findUnique: jest.fn().mockResolvedValue(current),
      update: jest.fn(),
      findMany: jest.fn().mockResolvedValue([{ id: 'old' }]),
      deleteMany: jest.fn(),
    },
    siteUrl: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'p1',
          url: 'https://a.fr/',
          label: null,
          currentState: 'BROKEN',
          site,
          checks: [
            {
              id: 'c1',
              startedAt: during,
              verdict: 'BROKEN',
              incidentType: 'HTTP_ERROR',
              reason: 'HTTP 500',
              durationMs: 900,
            },
          ],
        },
        { id: 'p2', url: 'https://a.fr/b', label: 'B', currentState: 'HEALTHY', site, checks: [] },
      ]),
    },
    incident: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'i0', siteId: 's1', type: 'JS_ERROR', openedAt: before, resolvedAt: during },
        { id: 'i1', siteId: 's1', type: 'HTTP_ERROR', openedAt: during, resolvedAt: null },
      ]),
    },
  });

  it('waits for the last page', async () => {
    const tx = createTx(cycle);
    await expect(completeCyclePage(tx as never, 'cycle', 'p1')).resolves.toBe(false);
    expect(tx.notificationCycle.update).toHaveBeenCalledWith({
      where: { id: 'cycle' },
      data: { pendingPageIds: ['p2'] },
    });
  });

  it('stores the sites, their checks and the incident events, then removes old cycles', async () => {
    const tx = createTx({ ...cycle, pendingPageIds: ['p2'] });
    await expect(completeCyclePage(tx as never, 'cycle', 'p2', during)).resolves.toBe(true);
    const { data } = tx.notificationCycle.update.mock.calls[0][0];
    expect(data).toMatchObject({ finishedAt: during, pendingPageIds: [] });
    expect(data.sites).toHaveLength(1);
    expect(data.sites[0]).toMatchObject({
      siteId: 's1',
      state: 'BROKEN',
      notifications: [
        { incidentId: 'i0', event: 'RESOLVED', at: during.toISOString() },
        { incidentId: 'i1', event: 'OPENED', at: during.toISOString() },
      ],
      pages: [{ pageId: 'p1', check: { id: 'c1', verdict: 'BROKEN' } }, { pageId: 'p2', check: null }],
    });
    expect(tx.siteUrl.findMany.mock.calls[0][0].where).toEqual({
      id: { in: ['p1', 'p2'] },
      organizationId: 'org-a',
    });
    expect(tx.notificationCycle.findMany.mock.calls[0][0].skip).toBe(MAX_STORED_CYCLES);
    expect(tx.notificationCycle.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['old'] } } });
  });

  it('ignores a finished or deleted cycle', async () => {
    for (const current of [{ ...cycle, finishedAt: during }, null]) {
      const tx = createTx(current);
      await expect(completeCyclePage(tx as never, 'cycle', 'p1')).resolves.toBe(false);
      expect(tx.notificationCycle.update).not.toHaveBeenCalled();
    }
  });
});

describe('NotificationCycleService', () => {
  const pages = [
    { id: 'p1', siteId: 's1', organizationId: 'org-a' },
    { id: 'p2', siteId: 's2', organizationId: 'org-b' },
  ];

  it('opens a cycle only where the webhook is enabled, with the queued pages', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'cycle-a' });
    const service = new NotificationCycleService({ CYCLE_STALE_MINUTES: 15 }, {
      organization: { findMany: jest.fn().mockResolvedValue([{ id: 'org-a' }]) },
      notificationCycle: { create },
    } as never);
    const queue = {
      getJob: jest.fn().mockResolvedValue(undefined),
      add: jest.fn().mockResolvedValue(undefined),
    };
    await dispatchDuePages(pages, queue, (ready) => service.open(ready));
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].data).toEqual({
      organizationId: 'org-a',
      pageIds: ['p1'],
      pendingPageIds: ['p1'],
    });
    expect(queue.add.mock.calls.map((call) => call[2])).toEqual(['cycle-a', undefined]);
  });

  it('never stops the monitoring when the cycle cannot be saved', async () => {
    const failing = jest.fn().mockRejectedValue(new Error('base indisponible'));
    const service = new NotificationCycleService({ CYCLE_STALE_MINUTES: 15 }, {
      organization: { findMany: failing },
      notificationCycle: { findMany: failing },
      $transaction: failing,
    } as never);
    await expect(service.open(pages)).resolves.toEqual(new Map());
    await expect(service.completePage('cycle', 'p1')).resolves.toBeUndefined();
    await expect(service.closeAbandoned(async () => false)).resolves.toBeUndefined();
  });

  it('closes only the pages whose job has disappeared', async () => {
    const service = new NotificationCycleService({ CYCLE_STALE_MINUTES: 15 }, {
      notificationCycle: {
        findMany: jest.fn().mockResolvedValue([{ id: 'cycle', pendingPageIds: ['p1', 'p2', 'p3'] }]),
      },
    } as never);
    const complete = jest.spyOn(service, 'completePage').mockResolvedValue(undefined);
    const jobs: Record<string, unknown> = {
      'inspect-url-p1': { data: { cycleId: 'cycle' }, getState: async () => 'waiting' },
      'inspect-url-p2': { data: { cycleId: 'autre' }, getState: async () => 'waiting' },
    };
    const queue = { getJob: async (id: string) => jobs[id] as never };
    await service.closeAbandoned((pageId, cycleId) => isCyclePageQueued(queue, pageId, cycleId));
    expect(complete.mock.calls).toEqual([
      ['cycle', 'p2'],
      ['cycle', 'p3'],
    ]);
  });
});

describe('InspectionProcessor', () => {
  const run = (attemptsMade: number) => {
    const completePage = jest.fn();
    const processor = new InspectionProcessor(
      {} as never,
      { siteUrl: { findFirst: jest.fn().mockRejectedValue(new Error('panne')) } } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { completePage } as never,
    );
    const job = {
      name: 'inspect-url',
      data: { siteUrlId: 'p1', siteId: 's1', organizationId: 'org-a', cycleId: 'cycle' },
      opts: { attempts: 3 },
      attemptsMade,
    };
    return { completePage, result: processor.process(job as never) };
  };

  it('counts a failed page in the cycle only after the last attempt', async () => {
    const first = run(0);
    await expect(first.result).rejects.toThrow('panne');
    expect(first.completePage).not.toHaveBeenCalled();
    const last = run(2);
    await expect(last.result).rejects.toThrow('panne');
    expect(last.completePage).toHaveBeenCalledWith('cycle', 'p1');
  });
});

describe('NotificationProcessor', () => {
  it.each([true, false])('sends the email only when the channel is enabled (%s)', async (enabled) => {
    const send = jest.fn();
    const update = jest.fn();
    const incident = {
      id: 'i1',
      type: 'HTTP_ERROR',
      pages: [],
      lastCheck: { reason: null, startedAt: during },
      site: {
        name: 'Site',
        url: 'https://a.fr/',
        alertEmails: ['alerte@exemple.test'],
        organization: { emailNotificationsEnabled: enabled },
      },
    };
    const processor = new NotificationProcessor(
      { ADMIN_ALERT_EMAIL: 'admin@exemple.test' } as never,
      { incident: { findUnique: jest.fn().mockResolvedValue(incident), update } } as never,
      { send } as never,
    );
    await processor.process({ name: 'notify', data: { incidentId: 'i1', kind: 'open' } } as never);
    expect(send).toHaveBeenCalledTimes(enabled ? 1 : 0);
    expect(update).toHaveBeenCalledTimes(enabled ? 1 : 0);
  });
});
