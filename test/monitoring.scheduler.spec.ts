jest.mock('@nestjs/bullmq', () => ({ InjectQueue: () => () => undefined }));
jest.mock('@nestjs/common', () => ({
  Inject: () => () => undefined,
  Injectable: () => (target: object) => target,
  Logger: class {
    log(): void {}
  },
}));
jest.mock('../src/webhooks/notification-cycle', () => ({}));
jest.mock('../src/config/env', () => ({ ENV: Symbol('ENV') }));
jest.mock('../src/prisma/prisma.module', () => ({ PrismaService: class {} }));

import { dispatchDuePages, type DuePage } from '../src/workers/dispatch-due-sites';
import { MonitoringScheduler } from '../src/workers/monitoring.scheduler';

describe('dispatchDuePages', () => {
  it('replaces failed jobs and skips active jobs, one job per page', async () => {
    const duePages: DuePage[] = [
      { id: 'active-page', siteId: 'site-a', organizationId: 'org-a' },
      { id: 'failed-page', siteId: 'site-a', organizationId: 'org-a' },
      { id: 'new-page', siteId: 'site-b', organizationId: 'org-b' },
    ];
    const jobs: Record<string, { getState: () => Promise<string>; remove: jest.Mock }> = {
      'inspect-url-active-page': {
        getState: jest.fn().mockResolvedValue('waiting'),
        remove: jest.fn(),
      },
      'inspect-url-failed-page': {
        getState: jest.fn().mockResolvedValue('failed'),
        remove: jest.fn().mockResolvedValue(undefined),
      },
    };
    const queue = {
      getJob: jest.fn(async (jobId: string) => jobs[jobId]),
      add: jest.fn().mockResolvedValue(undefined),
    };
    await expect(dispatchDuePages(duePages, queue)).resolves.toEqual({ queued: 2, skipped: 1 });
    expect(jobs['inspect-url-failed-page']?.remove).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenNthCalledWith(1, 'inspect-url-failed-page', duePages[1], undefined);
    expect(queue.add).toHaveBeenNthCalledWith(2, 'inspect-url-new-page', duePages[2], undefined);
  });
});

describe('MonitoringScheduler', () => {
  it('queues the pages returned by the per-organization site selection query', async () => {
    const pages: DuePage[] = [
      { id: 'page-a', siteId: 'site-a', organizationId: 'org-a' },
      { id: 'page-b', siteId: 'site-a', organizationId: 'org-a' },
      { id: 'page-c', siteId: 'site-b', organizationId: 'org-b' },
    ];
    const queryRaw = jest.fn().mockResolvedValue(pages);
    const inspectQueue = {
      getJob: jest.fn().mockResolvedValue(undefined),
      add: jest.fn().mockResolvedValue(undefined),
    };
    const closeAbandoned = jest.fn();
    const sendPending = jest.fn();
    const scheduler = new MonitoringScheduler(
      { SYNC_INTERVAL_CRON: '0 * * * *', BATCH_INTERVAL_CRON: '* * * * *' } as never,
      { $queryRaw: queryRaw } as never,
      {} as never,
      {} as never,
      inspectQueue as never,
      { open: jest.fn().mockResolvedValue(new Map([['org-b', 'cycle-b']])), closeAbandoned } as never,
      { sendPending } as never,
      {} as never,
    );

    await expect(scheduler.enqueueDueSites()).resolves.toEqual({ queued: 3, skipped: 0 });

    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(String(queryRaw.mock.calls[0][0])).toContain('ROW_NUMBER() OVER');
    expect(String(queryRaw.mock.calls[0][0])).toContain('"maxSitesPerCycle"');
    expect(inspectQueue.add).toHaveBeenCalledTimes(3);
    expect(closeAbandoned).toHaveBeenCalledTimes(1);
    expect(sendPending).toHaveBeenCalledTimes(1);
    expect(inspectQueue.add.mock.calls.map((call) => call[1].cycleId)).toEqual([
      undefined,
      undefined,
      'cycle-b',
    ]);
  });

  it('reschedules only when a frequency changes in the general settings', async () => {
    const env = { SYNC_INTERVAL_CRON: '0 * * * *', BATCH_INTERVAL_CRON: '* * * * *' };
    const queue = { upsertJobScheduler: jest.fn().mockResolvedValue(undefined) };
    let changed: () => Promise<void> = async () => undefined;
    const settings = {
      refreshSafely: jest.fn(),
      onChange: (listener: () => Promise<void>) => {
        changed = listener;
      },
    };
    const scheduler = new MonitoringScheduler(
      env as never,
      {} as never,
      queue as never,
      queue as never,
      {} as never,
      {} as never,
      {} as never,
      settings as never,
    );
    await scheduler.onModuleInit();
    expect(settings.refreshSafely).toHaveBeenCalledTimes(1);
    expect(queue.upsertJobScheduler).toHaveBeenCalledTimes(2);
    await changed();
    expect(queue.upsertJobScheduler).toHaveBeenCalledTimes(2);
    env.BATCH_INTERVAL_CRON = '*/5 * * * *';
    await changed();
    expect(queue.upsertJobScheduler).toHaveBeenLastCalledWith(
      'due-sites',
      expect.objectContaining({ pattern: '*/5 * * * *' }),
      expect.anything(),
    );
  });
});
