import { sameHost, syncPrimaryUrl } from '../src/sites/site-urls';

describe('sameHost', () => {
  it('requires the exact same host', () => {
    expect(sameHost('https://www.ex.com', 'https://www.ex.com/contact')).toBe(true);
    expect(sameHost('https://www.ex.com', 'https://ex.com/')).toBe(false);
    expect(sameHost('https://www.ex.com', 'https://shop.ex.com/')).toBe(false);
    expect(sameHost('https://www.ex.com', 'pas une url')).toBe(false);
  });
});

function fakeDb(pages: Array<{ id: string; url: string; isPrimary: boolean; monitoringEnabled: boolean }>) {
  return {
    siteUrl: {
      findMany: jest.fn().mockResolvedValue(pages),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      create: jest.fn().mockResolvedValue({}),
    },
    incidentPage: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
  };
}

const input = { siteId: 'site-a', organizationId: 'org-a', origin: 'SYNC' as const };

describe('syncPrimaryUrl', () => {
  it('does nothing when the primary url is unchanged', async () => {
    const db = fakeDb([{ id: 'p1', url: 'https://www.ex.com/', isPrimary: true, monitoringEnabled: true }]);
    await syncPrimaryUrl(db as never, { ...input, url: 'https://www.ex.com/' });
    expect(db.siteUrl.update).not.toHaveBeenCalled();
    expect(db.siteUrl.create).not.toHaveBeenCalled();
  });

  it('replaces the primary url and disables the old one and other-host pages', async () => {
    const db = fakeDb([
      { id: 'old', url: 'https://www.ex.com/', isPrimary: true, monitoringEnabled: true },
      { id: 'contact', url: 'https://www.ex.com/contact', isPrimary: false, monitoringEnabled: true },
      { id: 'same', url: 'https://new.ex.com/a-propos', isPrimary: false, monitoringEnabled: true },
    ]);
    await syncPrimaryUrl(db as never, { ...input, url: 'https://new.ex.com/' });

    expect(db.siteUrl.update).toHaveBeenNthCalledWith(1, {
      where: { id: 'old' },
      data: { isPrimary: false },
    });
    expect(db.siteUrl.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ url: 'https://new.ex.com/', isPrimary: true, origin: 'SYNC' }),
    });
    expect(db.siteUrl.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['old', 'contact'] } },
      data: { monitoringEnabled: false },
    });
    expect(db.incidentPage.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { siteUrlId: { in: ['old', 'contact'] }, resolvedAt: null } }),
    );
  });

  it('promotes an existing secondary page instead of creating a duplicate', async () => {
    const db = fakeDb([
      { id: 'old', url: 'https://www.ex.com/', isPrimary: true, monitoringEnabled: true },
      { id: 'contact', url: 'https://www.ex.com/contact', isPrimary: false, monitoringEnabled: true },
    ]);
    await syncPrimaryUrl(db as never, { ...input, url: 'https://www.ex.com/contact' });

    expect(db.siteUrl.create).not.toHaveBeenCalled();
    expect(db.siteUrl.update).toHaveBeenCalledWith({
      where: { id: 'contact' },
      data: expect.objectContaining({ isPrimary: true, monitoringEnabled: true }),
    });
    expect(db.siteUrl.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['old'] } },
      data: { monitoringEnabled: false },
    });
  });
});

import { planSecondaryPages, type ExistingPage } from '../src/sites/site-urls';
import { mapSourceUrls } from '../src/agents/collector/field-map';

describe('mapSourceUrls', () => {
  const primary = 'https://www.ex.com/';

  it('accepts strings and { url, label } on the same host, in source order', () => {
    expect(
      mapSourceUrls(
        ['https://www.ex.com/contact', { url: 'https://www.ex.com/qui-sommes', label: ' Qui sommes-nous ' }],
        primary,
      ),
    ).toEqual({
      urls: [
        { url: 'https://www.ex.com/contact', label: null },
        { url: 'https://www.ex.com/qui-sommes', label: 'Qui sommes-nous' },
      ],
      rejected: [],
    });
  });

  it('rejects other hosts and invalid urls, and drops duplicates and the primary url', () => {
    const result = mapSourceUrls(
      [
        'https://ex.com/contact',
        'https://shop.ex.com/',
        'ftp://www.ex.com/fichier',
        'pas une url',
        'https://WWW.ex.com/',
        'https://www.ex.com/contact',
        'https://www.ex.com/contact',
      ],
      primary,
    );
    expect(result.urls).toEqual([{ url: 'https://www.ex.com/contact', label: null }]);
    expect(result.rejected).toEqual([
      'https://ex.com/contact',
      'https://shop.ex.com/',
      'ftp://www.ex.com/fichier',
      'pas une url',
    ]);
  });

  it('returns nothing when the source has no urls field', () => {
    expect(mapSourceUrls(undefined, primary)).toEqual({ urls: [], rejected: [] });
  });
});

describe('planSecondaryPages', () => {
  const primary: ExistingPage = {
    id: 'home',
    url: 'https://www.ex.com/',
    label: null,
    isPrimary: true,
    origin: 'SYNC',
    monitoringEnabled: true,
  };
  const page = (id: string, patch: Partial<ExistingPage> = {}): ExistingPage => ({
    id,
    url: `https://www.ex.com/${id}`,
    label: null,
    isPrimary: false,
    origin: 'SYNC',
    monitoringEnabled: true,
    ...patch,
  });
  const incoming = (...ids: string[]) => ids.map((id) => ({ url: `https://www.ex.com/${id}`, label: null }));

  it('creates new pages and disables sync pages missing from the source', () => {
    expect(
      planSecondaryPages({ existing: [primary, page('old')], incoming: incoming('contact'), limit: 10 }),
    ).toEqual({
      create: [{ url: 'https://www.ex.com/contact', label: null }],
      enable: [],
      relabel: [],
      disable: ['old'],
      overflow: [],
    });
  });

  it('never touches manual pages but counts them in the limit', () => {
    const plan = planSecondaryPages({
      existing: [primary, page('manuelle', { origin: 'MANUAL' })],
      incoming: incoming('a', 'b'),
      limit: 3,
    });
    expect(plan.disable).toEqual([]);
    expect(plan.create.map((item) => item.url)).toEqual(['https://www.ex.com/a']);
    expect(plan.overflow).toEqual(['https://www.ex.com/b']);
  });

  it('keeps existing active pages when the limit was lowered, but blocks new ones', () => {
    const plan = planSecondaryPages({
      existing: [primary, page('a'), page('b'), page('c')],
      incoming: incoming('a', 'b', 'c', 'd'),
      limit: 2,
    });
    expect(plan.disable).toEqual([]);
    expect(plan.create).toEqual([]);
    expect(plan.overflow).toEqual(['https://www.ex.com/d']);
  });

  it('re-enables a disabled sync page back in the source, and updates labels', () => {
    const plan = planSecondaryPages({
      existing: [primary, page('a', { monitoringEnabled: false }), page('b', { label: 'Ancien' })],
      incoming: [
        { url: 'https://www.ex.com/a', label: 'A' },
        { url: 'https://www.ex.com/b', label: 'Nouveau' },
      ],
      limit: 10,
    });
    expect(plan.enable).toEqual([{ id: 'a', label: 'A' }]);
    expect(plan.relabel).toEqual([{ id: 'b', label: 'Nouveau' }]);
  });

  it('leaves a disabled manual page disabled even if the source lists it', () => {
    const plan = planSecondaryPages({
      existing: [primary, page('a', { origin: 'MANUAL', monitoringEnabled: false })],
      incoming: incoming('a'),
      limit: 10,
    });
    expect(plan).toEqual({ create: [], enable: [], relabel: [], disable: [], overflow: [] });
  });
});
