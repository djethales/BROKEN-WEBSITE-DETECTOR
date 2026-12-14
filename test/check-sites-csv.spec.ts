import { parseCsvArguments, parseCsvUrlColumn } from '../src/cli/check-sites-csv.utils';

describe('CSV manual check input', () => {
  it('reads a BOM-prefixed comma CSV and matches the URL column case-insensitively', () => {
    expect(
      parseCsvUrlColumn(
        '\uFEFFid,SiteS,label\r\n1,https://example.com/,"Main, page"\r\n',
        'sites',
      ),
    ).toEqual([
      {
        original: 'https://example.com/',
        normalized: 'https://example.com/',
        hostname: 'example.com',
      },
    ]);
  });

  it('detects semicolon CSVs, skips blank rows and deduplicates URLs', () => {
    expect(
      parseCsvUrlColumn(
        'id;sites;note\r\n1;https://example.com/;"label; with semicolon"\r\n2;;empty\r\n3;https://example.com;duplicate\r\n',
        'sites',
      ),
    ).toHaveLength(1);
  });

  it('reports missing columns, invalid URLs and malformed quoting', () => {
    expect(() => parseCsvUrlColumn('id;url\n1;https://example.com', 'sites')).toThrow(
      'Colonne "sites" introuvable',
    );
    expect(() => parseCsvUrlColumn('sites\nnot-a-url', 'sites')).toThrow(
      'Enregistrement CSV 2 : URL invalide',
    );
    expect(() => parseCsvUrlColumn('sites\n"https://example.com', 'sites')).toThrow(
      'guillemet non fermé',
    );
  });

  it('parses a local CSV path and requires both options', () => {
    expect(
      parseCsvArguments(['--file', 'C:\\Users\\Me\\sites list.csv', '--column', 'sites']),
    ).toEqual({ filePath: 'C:\\Users\\Me\\sites list.csv', column: 'sites' });
    expect(() => parseCsvArguments([])).toThrow('--file et --column');
    expect(() => parseCsvArguments(['--file', './sites.csv'])).toThrow(
      '--file et --column',
    );
  });
});
