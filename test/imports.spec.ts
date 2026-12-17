import 'reflect-metadata';
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { evaluateCandidates } from '../src/imports/candidates';
import { describePayload, payloadCandidates } from '../src/imports/json-payload';
import { fetchRemoteJson, isPublicAddress } from '../src/imports/remote-json';
import { previewTable, readTableFile, tableCandidates } from '../src/imports/table-file';
import { assertSafeXlsx } from '../src/imports/xlsx-guard';

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', 'imports', name));

describe('CSV files', () => {
  it.each([
    [',', 'nom,adresse\nA,https://a.fr'],
    [';', 'nom;adresse\nA;https://a.fr/?x=1,2,3'],
    ['\t', 'nom\tadresse\nA\thttps://a.fr'],
    ['|', 'nom|adresse\nA|https://a.fr'],
  ])('detects the delimiter %j and suggests columns', async (delimiter, text) => {
    const preview = previewTable(await readTableFile(Buffer.from(text)));
    expect(preview).toMatchObject({
      format: 'CSV',
      delimiter,
      hasHeader: true,
      rowCount: 1,
      suggested: { url: 1, name: 0, clientName: null },
    });
  });

  it('reads a list of addresses without header or delimiter', async () => {
    const preview = previewTable(await readTableFile(Buffer.from('https://a.fr\nhttps://b.fr\n')));
    expect(preview).toMatchObject({ hasHeader: false, rowCount: 2, suggested: { url: 0 } });
    expect(preview.columns[0].name).toBe('Colonne A');
  });

  it('reads Windows-1252 and UTF-16 text', async () => {
    const latin = await readTableFile(Buffer.from('Société;url\nÉté;https://a.fr', 'latin1'));
    expect(latin.rows[0].fields[0]).toBe('Société');
    const utf16 = await readTableFile(
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Société;url', 'utf16le')]),
    );
    expect(utf16.rows[0].fields).toEqual(['Société', 'url']);
  });

  it('keeps file line numbers after blank and multi-line records', async () => {
    const table = await readTableFile(Buffer.from('url,nom\n\n"https://a.fr","x\ny"\nhttps://b.fr,z'));
    expect(table.rows.map(({ line }) => line)).toEqual([1, 3, 5]);
  });

  it('rejects HTML, empty files, oversized lists and unknown columns', async () => {
    await expect(readTableFile(Buffer.from('<html></html>'))).rejects.toThrow('Format non reconnu');
    const empty = await readTableFile(Buffer.from('\n'));
    expect(() => previewTable(empty)).toThrow('vide');
    const large = await readTableFile(Buffer.from('url\n' + 'https://a.fr\n'.repeat(5001)));
    expect(() => previewTable(large)).toThrow('5000 lignes');
    const table = await readTableFile(Buffer.from('url\nhttps://a.fr'));
    expect(() => tableCandidates(table, { urlColumn: 4 })).toThrow('colonne choisie');
  });
});

describe('Excel files', () => {
  // Fichiers enregistrés par Excel : 200 sites, une formule et une adresse invalide.
  it.each([
    ['sites.xls', 'XLS'],
    ['sites.xlsx', 'XLSX'],
  ])('reads %s from its content', async (name, format) => {
    const table = await readTableFile(fixture(name));
    const preview = previewTable(table);
    expect(preview).toMatchObject({
      format,
      sheets: ['Vide', 'État'],
      sheet: 'État',
      rowCount: 202,
      suggested: { url: 2, name: 1, clientName: 3 },
    });
    const { accepted, rejected } = evaluateCandidates(
      tableCandidates(table, { urlColumn: 2, nameColumn: 1 }),
      [],
    );
    expect(accepted).toHaveLength(201);
    expect(accepted[199]).toMatchObject({ line: 202, url: 'https://www.exemple199.fr/page' });
    expect(accepted[199].name).toBe(`Site é€ 199 ${'x'.repeat(19)}`);
    expect(accepted[200]).toMatchObject({ name: 'Formule', url: 'https://formule.fr/' });
    expect(rejected).toEqual([expect.objectContaining({ code: 'INVALID', value: 'exemple.fr' })]);
  });

  it('reports an unknown sheet and damaged files', async () => {
    await expect(readTableFile(fixture('sites.xls'), 'Absente')).rejects.toThrow('introuvable');
    for (const name of ['sites.xls', 'sites.xlsx']) {
      const file = fixture(name);
      await expect(readTableFile(file.subarray(0, file.length / 2))).rejects.toThrow('Excel');
    }
  });

  const zip = (name: string, content: Buffer) => {
    const data = deflateRawSync(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt16LE(name.length, 28);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(30 + name.length + data.length, 16);
    return Buffer.concat([local, Buffer.from(name), data, central, Buffer.from(name), end]);
  };

  it('refuses a zip bomb and an abnormally large sheet', () => {
    expect(() => assertSafeXlsx(zip('a.xml', Buffer.alloc(60 * 1024 * 1024)))).toThrow('volumineux');
    expect(() =>
      assertSafeXlsx(zip('xl/worksheets/sheet1.xml', Buffer.from('<c r="XFD1048576"/>'))),
    ).toThrow('trop étendue');
  });
});

describe('evaluateCandidates', () => {
  const row = (line: number, url: string, name = '') => ({ line, url, name, clientName: '' });

  it('separates new, invalid, duplicate and existing addresses', () => {
    const { accepted, rejected } = evaluateCandidates(
      [
        row(1, ' https://a.fr/ '),
        row(2, 'https://A.fr'),
        row(3, 'https://connu.fr/page'),
        row(4, 'a.fr'),
        row(5, ''),
        row(6, 'ftp://a.fr'),
        row(7, 'https://pas valide'),
        row(8, 'javascript:alert(1)'),
        row(9, 'https://b.fr', 'B'),
      ],
      ['https://connu.fr/page'],
    );
    expect(accepted).toEqual([
      { line: 1, url: 'https://a.fr/', name: 'a.fr', clientName: null },
      { line: 9, url: 'https://b.fr', name: 'B', clientName: null },
    ]);
    expect(rejected.map(({ line, code }) => [line, code])).toEqual([
      [2, 'DUPLICATE'],
      [3, 'EXISTING'],
      [4, 'INVALID'],
      [5, 'INVALID'],
      [6, 'INVALID'],
      [7, 'INVALID'],
      [8, 'INVALID'],
    ]);
  });
});

describe('external API payload', () => {
  it('lists every collection and puts the one with addresses first', () => {
    const roots = describePayload({
      tags: ['a', 'b'],
      data: { sites: [{ id: 1, web: { url: 'https://a.fr' }, owner: { name: 'A' } }] },
    });
    expect(roots.map(({ path }) => path)).toEqual(['data.sites', 'tags']);
    expect(roots[0].properties[0]).toEqual({
      path: 'web.url',
      sample: 'https://a.fr',
      validUrls: 1,
    });
  });

  it('supports a root list of plain addresses', () => {
    const payload = ['https://a.fr', 'https://b.fr'];
    expect(describePayload(payload)[0]).toMatchObject({ path: '$', count: 2 });
    expect(
      payloadCandidates(payload, { rootPath: '$', urlProperty: '$' }).map(({ url }) => url),
    ).toEqual(payload);
  });

  it('explains wrong paths and ignores inherited properties', () => {
    const payload = { data: [{ url: 'https://a.fr' }] };
    expect(() => payloadCandidates(payload, { rootPath: 'sites', urlProperty: 'url' })).toThrow(
      'ne contient pas une liste',
    );
    expect(() =>
      payloadCandidates(payload, { rootPath: 'data', urlProperty: 'constructor.name' }),
    ).toThrow('absente');
    expect(() => describePayload({ ok: true })).toThrow('aucune liste');
  });
});

describe('external API requests', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.19.0.2',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '::1',
    '::ffff:127.0.0.1',
    'fd00::1',
    'fe80::1',
  ])('treats %s as private', (address) => expect(isPublicAddress(address)).toBe(false));

  it.each(['8.8.8.8', '2606:4700::1111'])('treats %s as public', (address) =>
    expect(isPublicAddress(address)).toBe(true),
  );

  let server: Server;
  let base: string;
  let hits = 0;
  beforeAll(async () => {
    server = createServer((request, response) => {
      hits += 1;
      if (request.url === '/redirect') {
        response.writeHead(302, { location: '/ok' }).end();
      } else if (request.url === '/text') {
        response.end('bonjour');
      } else if (request.url === '/large') {
        response.end(Buffer.alloc(6 * 1024 * 1024, 32));
      } else if (request.headers['x-api-key'] !== 'secret') {
        response.writeHead(401).end();
      } else {
        response.end('[{"url":"https://a.fr"}]');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));

  it('never connects to a private host, by address or by name', async () => {
    const { port } = server.address() as AddressInfo;
    const before = hits;
    for (const host of ['127.0.0.1', 'localhost', '2130706433', '[::1]', '[::ffff:7f00:1]']) {
      await expect(
        fetchRemoteJson({ url: `http://${host}:${port}/ok`, allowPrivateHosts: false }),
      ).rejects.toThrow('Adresse non autorisée');
    }
    expect(hits).toBe(before);
  });

  it('sends the key and explains failures', async () => {
    const call = (path: string, headerValue?: string) =>
      fetchRemoteJson({
        url: base + path,
        headerName: 'X-API-Key',
        headerValue,
        allowPrivateHosts: true,
      });
    await expect(call('/ok', 'secret')).resolves.toEqual([{ url: 'https://a.fr' }]);
    await expect(call('/ok')).rejects.toThrow('HTTP 401');
    await expect(call('/redirect')).rejects.toThrow('redirige');
    await expect(call('/text')).rejects.toThrow('JSON');
    await expect(call('/large')).rejects.toThrow('5 Mo');
  });
});
