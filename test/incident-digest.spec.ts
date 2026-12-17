jest.mock('@nestjs/common', () => ({
  Inject: () => () => undefined,
  Injectable: () => (target: object) => target,
  Logger: class {
    log(): void {}
    error(): void {}
  },
}));
jest.mock('@nestjs/bullmq', () => ({ InjectQueue: () => () => undefined }));
jest.mock('../src/config/env', () => ({ ENV: Symbol('ENV') }));
jest.mock('../src/prisma/prisma.module', () => ({ PrismaService: class {} }));

import { IncidentDigestService } from '../src/notifications/incident-digest.service';

const now = new Date('2026-12-16T12:00:00Z');
const minutesAgo = (value: number) => new Date(now.getTime() - value * 60_000);
const page = (url: string, change: object = {}) => ({
  type: 'HTTP_ERROR',
  resolvedAt: null,
  siteUrl: { url, label: null, stateReason: 'HTTP 500', monitoringEnabled: true, ...change },
});
const incident = (id: string, pages: unknown[], change: object = {}, alertEmails: string[] = []) => ({
  id,
  type: 'HTTP_ERROR',
  openedAt: minutesAgo(2),
  resolvedAt: null,
  notifiedOpenAt: null,
  site: { id: `site-${id}`, name: `Site ${id}`, url: `https://${id}.test/`, alertEmails },
  pages,
  ...change,
});

function setup(
  incidents: unknown[],
  options: {
    organization?: object;
    organizationId?: string;
    provider?: 'smtp' | 'disabled';
    waiting?: boolean;
    run?: boolean;
  } = {},
) {
  const addBulk = jest.fn();
  const updateMany = jest.fn();
  const prisma = {
    organization: {
      findMany: jest.fn().mockResolvedValue([{ id: options.organizationId ?? 'legacy-default' }]),
      findUnique: jest.fn().mockResolvedValue({
        name: 'Agence',
        adminEmailEnabled: true,
        memberships: [{ user: { email: 'chef@exemple.test' } }],
        notificationEmails: [
          { id: 'e1', email: 'equipe@exemple.test', isActive: true },
          { id: 'e2', email: 'absent@exemple.test', isActive: false },
        ],
        ...options.organization,
      }),
    },
    incident: { findMany: jest.fn().mockResolvedValue(incidents), updateMany },
    siteUrl: { findFirst: jest.fn().mockResolvedValue(options.waiting ? { id: 'p' } : null) },
    manualRun: { findFirst: jest.fn().mockResolvedValue(options.run ? { id: 'r' } : null) },
  };
  const service = new IncidentDigestService(
    {
      ADMIN_ALERT_EMAIL: 'secours@exemple.test',
      CYCLE_STALE_MINUTES: 15,
      DASHBOARD_BASE_URL: 'https://monitor.test',
      MAIL_PROVIDER: options.provider ?? 'smtp',
    },
    prisma as never,
    { addBulk } as never,
  );
  const mails = async () => {
    await service.sendPending(now);
    return (addBulk.mock.calls[0]?.[0] ?? []).map((job: { data: unknown }) => job.data) as Array<{
      to: string[];
      subject: string;
      text: string;
    }>;
  };
  return { mails, updateMany, prisma };
}

describe('IncidentDigestService', () => {
  it('sends one mail with the tree of every broken site and the recovered ones', async () => {
    const { mails, updateMany } = setup([
      incident('a', [
        page('https://a.test/'),
        page('https://a.test/contact', { label: 'Contact', stateReason: null }),
        { ...page('https://a.test/ok'), resolvedAt: minutesAgo(1) },
      ]),
      incident('b', [page('https://b.test/')], { notifiedOpenAt: minutesAgo(90) }),
      incident('c', [{ ...page('https://c.test/'), resolvedAt: minutesAgo(1) }], {
        resolvedAt: minutesAgo(1),
        notifiedOpenAt: minutesAgo(90),
      }),
    ]);
    expect(await mails()).toEqual([
      {
        to: ['chef@exemple.test', 'equipe@exemple.test'],
        subject: '[Monitor] 2 sites en panne — Agence',
        text: `3 liens ne fonctionnent pas sur 2 sites.

SITES EN PANNE (2)

Site a [nouveau]
├─ https://a.test/ : Erreur HTTP — HTTP 500
└─ https://a.test/contact (Contact) : Erreur HTTP

Site b
└─ https://b.test/ : Erreur HTTP — HTTP 500

SITES RÉTABLIS (1)

Site c
└─ https://c.test/ : fonctionne de nouveau

Voir les incidents : https://monitor.test/incidents`,
      },
    ]);
    expect(updateMany.mock.calls.map(([query]) => query)).toEqual([
      { where: { id: { in: ['a'] } }, data: { notifiedOpenAt: now } },
      { where: { id: { in: ['c'] } }, data: { notifiedResolvedAt: now } },
    ]);
  });

  it('gives a site address only its own sites, in a separate mail', async () => {
    const { mails } = setup([
      incident('a', [page('https://a.test/')], {}, ['Client@a.test', 'absent@exemple.test']),
      incident('b', [page('https://b.test/')], {}, ['chef@exemple.test']),
    ]);
    const [all, client, ...others] = await mails();
    expect(others).toHaveLength(0);
    expect(all.text).toContain('https://b.test/');
    expect(client.to).toEqual(['client@a.test']);
    expect(client.text).toContain('https://a.test/');
    expect(client.text).not.toContain('b.test');
    expect(client.text).not.toContain('monitor.test');
  });

  it('writes to the owner separately outside the default organization', async () => {
    const { mails } = setup([incident('a', [page('https://a.test/')])], { organizationId: 'org-b' });
    expect((await mails()).map((mail) => mail.to)).toEqual([
      ['chef@exemple.test'],
      ['equipe@exemple.test'],
    ]);
  });

  it('keeps the incidents to announce while the mail is not configured', async () => {
    const { mails, updateMany } = setup([incident('a', [page('https://a.test/')])], {
      provider: 'disabled',
    });
    expect(await mails()).toEqual([]);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('waits for the checks in progress, but not longer than the limit', async () => {
    for (const options of [{ waiting: true }, { run: true }]) {
      const waiting = setup([incident('a', [page('https://a.test/')])], options);
      expect(await waiting.mails()).toEqual([]);
      expect(waiting.updateMany).not.toHaveBeenCalled();
    }
    const late = setup([incident('a', [page('https://a.test/')], { openedAt: minutesAgo(15) })], {
      waiting: true,
    });
    expect(await late.mails()).toHaveLength(1);
  });

  it('sends nothing without news or without any active address', async () => {
    const known = setup([incident('a', [page('https://a.test/')], { notifiedOpenAt: minutesAgo(90) })]);
    expect(await known.mails()).toEqual([]);
    const nobody = setup([incident('a', [page('https://a.test/')])], {
      organization: { adminEmailEnabled: false, notificationEmails: [] },
    });
    expect(await nobody.mails()).toEqual([]);
    expect(nobody.updateMany).not.toHaveBeenCalled();
  });

  it('never stops the monitoring on an error', async () => {
    const { mails, prisma } = setup([]);
    prisma.incident.findMany.mockRejectedValue(new Error('base indisponible'));
    await expect(mails()).resolves.toEqual([]);
  });
});
