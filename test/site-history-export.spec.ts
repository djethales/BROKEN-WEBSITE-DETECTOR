jest.mock('@nestjs/common', () => ({
  Injectable: () => (target: object) => target,
  Logger: class {
    log(): void {}
    error(): void {}
  },
}));
jest.mock('node:fs/promises', () => ({
  mkdir: jest.fn().mockResolvedValue(undefined),
  rename: jest.fn().mockResolvedValue(undefined),
  unlink: jest.fn().mockResolvedValue(undefined),
  writeFile: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../src/prisma/prisma.module', () => ({ PrismaService: class {} }));

import {
  isSiteCycleComplete,
  serializeSiteHistoryCsv,
} from '../src/workers/site-history-export.utils';
import { SiteHistoryExportService } from '../src/workers/site-history-export';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

describe('site history export', () => {
  const firstCheckAt = new Date('2026-12-14T10:00:00.000Z');
  const secondCheckAt = new Date('2026-12-14T11:00:00.000Z');

  it('waits until every active URL has a newly applied check', () => {
    const previousPages = [
      { siteUrlId: 'url-a', checkId: 'check-a1' },
      { siteUrlId: 'url-b', checkId: 'check-b1' },
    ];
    const check = (id: string, startedAt: Date) => ({
      id,
      startedAt,
      verdict: 'HEALTHY',
      incidentType: null,
      reason: null,
      durationMs: 500,
    });
    const pages = [
      {
        id: 'url-a',
        url: 'https://example.com/',
        label: null,
        currentState: 'HEALTHY',
        lastCheckedAt: secondCheckAt,
        checks: [check('check-a2', secondCheckAt)],
      },
      {
        id: 'url-b',
        url: 'https://example.com/contact',
        label: null,
        currentState: 'HEALTHY',
        lastCheckedAt: firstCheckAt,
        checks: [check('check-b1', firstCheckAt)],
      },
    ];

    expect(isSiteCycleComplete(pages, previousPages)).toBe(false);
    expect(
      isSiteCycleComplete(
        pages.map((page) => ({
          ...page,
          lastCheckedAt: secondCheckAt,
          checks: [check(`${page.id}-new`, secondCheckAt)],
        })),
        previousPages,
      ),
    ).toBe(true);
  });

  it('does not export a check before the state transition has been applied', () => {
    expect(
      isSiteCycleComplete(
        [
          {
            id: 'url-a',
            url: 'https://example.com/',
            label: null,
            currentState: 'BROKEN',
            lastCheckedAt: firstCheckAt,
            checks: [
              {
                id: 'check-a',
                startedAt: secondCheckAt,
                verdict: 'BROKEN',
                incidentType: null,
                reason: null,
                durationMs: 500,
              },
            ],
          },
        ],
        null,
      ),
    ).toBe(false);
  });

  it('writes one escaped CSV row per URL with the site broken flag and check details', () => {
    const csv = serializeSiteHistoryCsv([
      {
        siteId: 'site-1',
        siteName: 'Client "Alpha"',
        siteState: 'BROKEN',
        completedAt: secondCheckAt,
        pages: [
          {
            siteUrlId: 'url-1',
            url: 'https://example.com/contact',
            label: 'Contact; support',
            pageState: 'BROKEN',
            checkId: 'check-1',
            checkedAt: secondCheckAt.toISOString(),
            verdict: 'BROKEN',
            incidentType: 'HTTP_ERROR',
            reason: '=HYPERLINK("https://example.net")',
            durationMs: 1200,
          },
          {
            siteUrlId: 'url-2',
            url: 'https://example.com/',
            label: null,
            pageState: 'HEALTHY',
            checkId: 'check-2',
            checkedAt: secondCheckAt.toISOString(),
            verdict: 'HEALTHY',
            incidentType: null,
            reason: null,
            durationMs: 500,
          },
        ],
      },
    ]);

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.split('\r\n')).toHaveLength(4);
    expect(csv).toContain('"site-1";"Client ""Alpha""";"BROKEN";"oui"');
    expect(csv).toContain('"Contact; support"');
    expect(csv).toContain(`"'=HYPERLINK(""https://example.net"")"`);
    expect(csv).toContain('"https://example.com/"');
    expect(csv).toContain('"https://example.com/contact"');
  });

  it('rebuilds one local CSV per organization and removes the former shared export', async () => {
    const snapshot = (siteId: string) => ({
      siteId,
      siteName: `Site ${siteId}`,
      siteState: 'HEALTHY',
      completedAt: secondCheckAt,
      pages: [
        {
          siteUrlId: `url-${siteId}`,
          url: `https://${siteId}.example.com/`,
          label: null,
          pageState: 'HEALTHY',
          checkId: `check-${siteId}`,
          checkedAt: secondCheckAt.toISOString(),
          verdict: 'HEALTHY',
          incidentType: null,
          reason: null,
          durationMs: 500,
        },
      ],
    });
    const findMany = jest.fn(async (args: { where: { site: { organizationId: string } } }) => [
      snapshot(args.where.site.organizationId === 'org-a' ? 'a' : 'b'),
    ]);
    const queryRaw = jest.fn().mockResolvedValue([
      { organizationId: 'org-a' },
      { organizationId: 'org-b' },
    ]);
    const service = new SiteHistoryExportService(
      { $queryRaw: queryRaw, siteCycleExport: { findMany } } as never,
    );
    const outputDirectory = join(process.cwd(), 'exports');

    await service.onModuleInit();

    expect(findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ where: { site: { organizationId: 'org-a' } } }),
    );
    expect(findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ where: { site: { organizationId: 'org-b' } } }),
    );
    expect(writeFile).toHaveBeenNthCalledWith(
      1,
      join(outputDirectory, 'notifications-org-a.csv.tmp'),
      expect.stringContaining('"a";"Site a"'),
      { encoding: 'utf8' },
    );
    expect(writeFile).toHaveBeenNthCalledWith(
      2,
      join(outputDirectory, 'notifications-org-b.csv.tmp'),
      expect.stringContaining('"b";"Site b"'),
      { encoding: 'utf8' },
    );
    expect(rename).toHaveBeenNthCalledWith(
      1,
      join(outputDirectory, 'notifications-org-a.csv.tmp'),
      join(outputDirectory, 'notifications-org-a.csv'),
    );
    expect(unlink).toHaveBeenCalledWith(join(outputDirectory, 'notifications.csv'));
    expect(mkdir).toHaveBeenCalledWith(outputDirectory, { recursive: true });
  });
});
