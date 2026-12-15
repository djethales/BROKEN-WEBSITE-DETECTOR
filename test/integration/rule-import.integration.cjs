require('reflect-metadata');

const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const { Module, ValidationPipe } = require('@nestjs/common');
const { APP_GUARD, NestFactory } = require('@nestjs/core');
const request = require('supertest');
const { AuthGuard } = require('../../dist/auth/auth.guard');
const { AuthService } = require('../../dist/auth/auth.service');
const { RolesGuard } = require('../../dist/auth/roles.guard');
const { ENV } = require('../../dist/config/env');
const { RuleImportController } = require('../../dist/imports/rule-import.controller');
const { RuleImportService } = require('../../dist/imports/rule-import.service');
const { PrismaService } = require('../../dist/prisma/prisma.module');

// Base simulée : seules les opérations de l'import sont reproduites.
let rules = [];
const tx = {
  errorRule: {
    findMany: async ({ where }) =>
      rules.filter((rule) => rule.organizationId === where.organizationId),
    createMany: async ({ data }) => {
      rules.push(...data);
      return { count: data.length };
    },
  },
};
const users = {
  admin: { userId: 'u1', organizationId: 'org-a', role: 'ADMIN' },
  operator: { userId: 'u2', organizationId: 'org-a', role: 'OPERATOR' },
};

class RuleImportIntegrationModule {}
Module({
  controllers: [RuleImportController],
  providers: [
    RuleImportService,
    { provide: PrismaService, useValue: { ...tx, $transaction: async (action) => action(tx) } },
    { provide: AuthService, useValue: { authenticate: async (token) => users[token] ?? null } },
    { provide: ENV, useValue: { CORS_ORIGINS: 'http://localhost:5173' } },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})(RuleImportIntegrationModule);

let app;
before(async () => {
  app = await NestFactory.create(RuleImportIntegrationModule, { logger: false });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  await app.init();
});
after(() => app.close());
beforeEach(() => {
  rules = [{ organizationId: 'org-b', ruleId: 'EXEMPLE_IGNORER_CHAT' }];
});

const call = (method, path, token) =>
  request(app.getHttpServer())[method](path).set('Cookie', `monitor_session=${token}`);

test('only owners and administrators can import rules', async () => {
  assert.equal((await call('post', '/rules/import', 'operator')).status, 403);
  assert.equal((await call('get', '/rules/import/template', 'operator')).status, 403);
  assert.equal((await request(app.getHttpServer()).post('/rules/import')).status, 401);
});

test('the downloaded template is checked, imported once, then ignored', async () => {
  const template = await call('get', '/rules/import/template', 'admin').expect(200);
  assert.match(template.headers['content-disposition'], /modele-regles\.csv/);
  const send = (dryRun) =>
    call('post', '/rules/import', 'admin')
      .field('dryRun', String(dryRun))
      .attach('file', Buffer.from(template.text), 'modele.csv')
      .expect(200);

  assert.equal((await send(true)).body.created, 2);
  assert.equal(rules.length, 1);
  assert.equal((await send(false)).body.created, 2);
  assert.deepEqual(rules.slice(1).map((rule) => rule.organizationId), ['org-a', 'org-a']);
  const again = await send(false);
  assert.equal(again.body.created, 0);
  assert.deepEqual(again.body.rejectedRows.map((row) => row.code), ['EXISTING', 'EXISTING']);
});

test('a missing file and an organization sent by the client are refused', async () => {
  const missing = await call('post', '/rules/import', 'admin').field('dryRun', 'true');
  assert.equal(missing.status, 400);
  assert.match(missing.body.message, /Choisissez un fichier/);
  const forged = await call('post', '/rules/import', 'admin')
    .field('organizationId', 'org-b')
    .attach('file', Buffer.from('x'), 'x.csv');
  assert.equal(forged.status, 400);
});
