import { dispatchDuePages, type DuePage } from '../src/workers/dispatch-due-sites';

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
    expect(queue.add).toHaveBeenNthCalledWith(1, 'inspect-url-failed-page', duePages[1]);
    expect(queue.add).toHaveBeenNthCalledWith(2, 'inspect-url-new-page', duePages[2]);
  });
});
