require('reflect-metadata');

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
const { after, before, beforeEach, test } = require('node:test');
const { Module, ValidationPipe } = require('@nestjs/common');
const { APP_GUARD, NestFactory } = require('@nestjs/core');
const request = require('supertest');
const { CollectorService } = require('../../dist/agents/collector/collector.service');
const { AuthGuard } = require('../../dist/auth/auth.guard');
const { AuthService } = require('../../dist/auth/auth.service');
const { RolesGuard } = require('../../dist/auth/roles.guard');
const { ENV } = require('../../dist/config/env');
const { ImportController } = require('../../dist/imports/import.controller');
const { ImportService } = require('../../dist/imports/import.service');
const { PrismaService } = require('../../dist/prisma/prisma.module');

// Base simulée : seules les opérations de l'import sont reproduites.
let sites = [];
let pages = [];
const tx = {
  $queryRaw: async () => [],
  site: { createMany: async ({ data }) => sites.push(...data) },
  siteUrl: {
    findMany: async ({ where }) =>
      pages.filter((page) => page.organizationId === where.organizationId),
    createMany: async ({ data }) => pages.push(...data),
  },
};
const prisma = { ...tx, $transaction: async (action) => action(tx) };
const users = {
  operator: { userId: 'u1', organizationId: 'org-a', role: 'OPERATOR' },
  viewer: { userId: 'u2', organizationId: 'org-a', role: 'VIEWER' },
};
const env = { CORS_ORIGINS: 'http://localhost:5173', IMPORT_ALLOW_PRIVATE_HOSTS: true };

class ImportIntegrationModule {}
Module({
  controllers: [ImportController],
  providers: [
    ImportService,
    { provide: PrismaService, useValue: prisma },
    { provide: AuthService, useValue: { authenticate: async (token) => users[token] ?? null } },
    { provide: ENV, useValue: env },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})(ImportIntegrationModule);

let app;
let source;
let sourceUrl;
before(async () => {
  app = await NestFactory.create(ImportIntegrationModule, { logger: false });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  await app.init();
  source = createServer((_request, response) =>
    response.end(
      JSON.stringify({
        data: { sites: [{ web: { url: 'https://a.fr' }, name: 'A' }, { web: { url: 'a.fr' } }] },
      }),
    ),
  );
  await new Promise((resolve) => source.listen(0, '127.0.0.1', resolve));
  sourceUrl = `http://127.0.0.1:${source.address().port}/sites`;
});
after(async () => {
  source.close();
  await app.close();
});
beforeEach(() => {
  env.IMPORT_ALLOW_PRIVATE_HOSTS = true;
  sites = [];
  pages = [{ organizationId: 'org-b', url: 'https://a.fr' }];
});

const post = (path, token = 'operator') => {
  const call = request(app.getHttpServer()).post(`/sites/import/${path}`);
  return token ? call.set('Cookie', `monitor_session=${token}`) : call;
};
const csv = Buffer.from('nom;adresse\nA;https://a.fr\nB;pas-une-url\nC;https://a.fr/');

test('a viewer or an anonymous visitor cannot use any import route', async () => {
  for (const path of ['file/preview', 'file', 'api/preview', 'api']) {
    assert.equal((await post(path, 'viewer')).status, 403);
    assert.equal((await post(path, null)).status, 401);
  }
});

test('a CSV is previewed, checked without writing, then imported once', async () => {
  const preview = await post('file/preview').attach('file', csv, 'sites.csv').expect(200);
  assert.equal(preview.body.delimiter, ';');
  assert.deepEqual(preview.body.suggested, { url: 1, name: 0, clientName: null });

  const send = (dryRun) =>
    post('file')
      .field('urlColumn', '1')
      .field('nameColumn', '0')
      .field('hasHeader', 'true')
      .field('dryRun', String(dryRun))
      .attach('file', csv, 'sites.csv');
  const check = await send(true).expect(200);
  assert.deepEqual(
    [check.body.accepted, check.body.invalid, check.body.duplicates, check.body.existing],
    [1, 1, 1, 0],
  );
  assert.equal(sites.length, 0);

  await send(false).expect(200);
  assert.equal(sites.length, 1);
  assert.equal(sites[0].organizationId, 'org-a');
  assert.equal(sites[0].sourceStatus, 'manual');
  assert.match(sites[0].externalId, /^api-/);
  assert.equal(pages.at(-1).siteId, sites[0].id);
  assert.equal(pages.at(-1).isPrimary, true);

  const again = await send(false).expect(200);
  assert.equal(again.body.existing, 1);
  assert.equal(sites.length, 1);
});

test('both Excel formats are accepted whatever the extension', async () => {
  for (const [name, format] of [
    ['sites.xls', 'XLS'],
    ['sites.xlsx', 'XLSX'],
  ]) {
    const file = readFileSync(join(__dirname, '..', 'fixtures', 'imports', name));
    const preview = await post('file/preview').attach('file', file, 'data.csv').expect(200);
    assert.equal(preview.body.format, format);
  }
});

test('missing, oversized or unmapped files are refused', async () => {
  const missing = await post('file/preview').expect(400);
  assert.match(missing.body.message, /Choisissez un fichier/);
  await post('file/preview').attach('file', Buffer.alloc(6 * 1024 * 1024, 65), 'a.csv').expect(413);
  const unmapped = await post('file').attach('file', csv, 'sites.csv').expect(400);
  assert.match(unmapped.body.message.join(' '), /Choisissez la colonne/);
});

test('an external API is described then imported with the chosen paths', async () => {
  const preview = await post('api/preview').send({ url: sourceUrl }).expect(200);
  assert.equal(preview.body.roots[0].path, 'data.sites');
  assert.equal(preview.body.roots[0].properties[0].path, 'web.url');

  const report = await post('api')
    .send({ url: sourceUrl, rootPath: 'data.sites', urlProperty: 'web.url', nameProperty: 'name' })
    .expect(200);
  assert.deepEqual([report.body.accepted, report.body.invalid], [1, 1]);
  assert.equal(sites[0].name, 'A');
});

test('private addresses and unsafe headers are refused', async () => {
  env.IMPORT_ALLOW_PRIVATE_HOSTS = false;
  const blocked = await post('api/preview').send({ url: sourceUrl }).expect(400);
  assert.match(blocked.body.message, /Adresse non autorisée/);
  await post('api/preview').send({ url: 'file:///etc/passwd' }).expect(400);
  await post('api/preview')
    .send({ url: 'https://a.fr', headerName: 'Host', headerValue: 'x' })
    .expect(400);
});

test('the scheduled synchronization leaves manual and imported sites out of its scope', async () => {
  let where;
  const collector = new CollectorService(
    { SITES_ENDPOINT_URL: sourceUrl, SITES_ENDPOINT_TOKEN: '', SOURCE_STATUS_MAP: {} },
    {
      site: {
        findMany: async (query) => {
          where = query.where;
          return [];
        },
      },
    },
  );
  await collector.syncOrganization({ id: 'org-a', maxUrlsPerSite: 10 }, { sites: [], skipped: [] });
  assert.deepEqual(where, {
    organizationId: 'org-a',
    NOT: { externalId: { startsWith: 'api-' }, sourceStatus: 'manual' },
  });
});
