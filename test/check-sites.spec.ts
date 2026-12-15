import { parseUrlArguments, resolveSiteIds, type CandidateSite } from '../src/cli/check-sites.utils';

describe('manual check CLI URL handling', () => {
  it('normalizes and deduplicates URL arguments', () => {
    expect(
      parseUrlArguments([
        '--url',
        'HTTPS://example.com',
        '--url',
        'https://example.com/',
        '--url',
        'https://example.com/contact',
      ]),
    ).toEqual([
      {
        original: 'HTTPS://example.com',
        normalized: 'https://example.com/',
        hostname: 'example.com',
      },
      {
        original: 'https://example.com/contact',
        normalized: 'https://example.com/contact',
        hostname: 'example.com',
      },
    ]);
  });

  it('resolves multiple URLs from one site to a single site run', () => {
    const sites: CandidateSite[] = [
      {
        id: 'site-a',
        name: 'Example',
        monitoringEnabled: true,
        urls: [
          { url: 'https://example.com/', monitoringEnabled: true },
          { url: 'https://example.com/contact', monitoringEnabled: true },
        ],
      },
    ];
    const requested = parseUrlArguments([
      '--url',
      'https://example.com/',
      '--url',
      'https://example.com/contact',
    ]);

    expect(resolveSiteIds(requested, sites)).toEqual(['site-a']);
  });

  it('refuses URLs that are missing, ambiguous or disabled', () => {
    const requested = parseUrlArguments(['--url', 'https://example.com/']);
    const activeSite: CandidateSite = {
      id: 'site-a',
      name: 'Example',
      monitoringEnabled: true,
      urls: [{ url: 'https://example.com/', monitoringEnabled: true }],
    };

    expect(() => resolveSiteIds(requested, [])).toThrow('URL non enregistrée');
    expect(() => resolveSiteIds(requested, [activeSite, activeSite])).toThrow(
      'URL associée à plusieurs sites',
    );
    expect(() =>
      resolveSiteIds(requested, [
        { ...activeSite, urls: [{ url: 'https://example.com/', monitoringEnabled: false }] },
      ]),
    ).toThrow('URL désactivée');
  });

  it('accepts only HTTP(S) URLs and requires a value after each --url', () => {
    expect(() => parseUrlArguments(['--url', 'ftp://example.com'])).toThrow('HTTP et HTTPS');
    expect(() => parseUrlArguments(['--url'])).toThrow('suivie d’une URL');
    expect(() => parseUrlArguments(['https://example.com'])).toThrow('Argument inconnu');
  });
});
