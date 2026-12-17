import {
  isSiteCycleComplete,
  serializeSiteHistoryCsv,
} from '../src/workers/site-history.utils';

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
});
