require('reflect-metadata');

const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const { Global, Module, ValidationPipe } = require('@nestjs/common');
const { APP_GUARD, NestFactory } = require('@nestjs/core');
const request = require('supertest');
const { AuthGuard } = require('../../dist/auth/auth.guard');
const { AuthService } = require('../../dist/auth/auth.service');
const { hashPassword } = require('../../dist/auth/password');
const { RolesGuard } = require('../../dist/auth/roles.guard');
const { DeletionModule } = require('../../dist/deletion/deletion.module');
const { ENV } = require('../../dist/config/env');
const { PrismaService } = require('../../dist/prisma/prisma.module');
const { RateLimitService } = require('../../dist/rate-limit/rate-limit.service');

// Les requêtes SQL sont vérifiées par deletion-database.integration.cjs.
const person = (role, organizationId = 'org-b', isPlatformOwner = false) => ({
  userId: `${role}-${organizationId}`,
  organizationId,
  role,
  isPlatformOwner,
});
const users = {
  principal: person('OWNER', 'org-b', true),
  home: person('OWNER', 'legacy-default', true),
  owner: person('OWNER'),
  admin: person('ADMIN'),
  operator: person('OPERATOR'),
  viewer: person('VIEWER'),
};
const attempts = [];
let transactions = 0;
let passwordHash;
const prisma = {
  user: { findUnique: async () => ({ passwordHash }) },
  $transaction: async () => {
    transactions += 1;
    return {};
  },
};
const limiter = {
  enforce: async (_policy, identity) => attempts.push(['enforce', identity]),
  reset: async (_policy, identity) => attempts.push(['reset', identity]),
};

class SharedModule {}
Global()(SharedModule);
const auth = new AuthService(prisma, {}, {});
auth.authenticate = async (token) => users[token] ?? null;
Module({
  providers: [
    { provide: PrismaService, useValue: prisma },
    { provide: AuthService, useValue: auth },
    { provide: RateLimitService, useValue: limiter },
    { provide: ENV, useValue: { CORS_ORIGINS: 'http://localhost:5173' } },
  ],
  exports: [PrismaService, AuthService, RateLimitService, ENV],
})(SharedModule);
class DeletionIntegrationModule {}
Module({
  imports: [SharedModule, DeletionModule],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})(DeletionIntegrationModule);

let app;
before(async () => {
  passwordHash = await hashPassword('bon mot de passe');
  app = await NestFactory.create(DeletionIntegrationModule, { logger: false });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  await app.init();
});
after(() => app.close());
beforeEach(() => {
  attempts.length = 0;
  transactions = 0;
});

const call = (method, path, user, body) => {
  const sent = request(app.getHttpServer())[method](path);
  return (user ? sent.set('Cookie', `monitor_session=${user}`) : sent).send(body);
};
const routes = [
  ['delete', '/sites/s1/permanent'],
  ['delete', '/sites/s1/history'],
  ['post', '/organization/clear-sites'],
  ['post', '/organization/clear-history'],
  ['post', '/organization/reset'],
  ['post', '/organization/delete'],
];
const confirmed = { organizationId: 'org-b', password: 'bon mot de passe' };

test('only administrators reach the deletions', async () => {
  for (const [method, path] of routes) {
    await call(method, path).expect(401);
    await call(method, path, 'viewer', {}).expect(403);
    await call(method, path, 'operator', {}).expect(403);
  }
  assert.equal(transactions, 0);
  await call('delete', '/sites/s1/permanent', 'admin').expect(200);
  await call('delete', '/sites/s1/history', 'admin').expect(200);
  for (const path of ['clear-sites', 'clear-history']) {
    await call('post', `/organization/${path}`, 'admin', { organizationId: 'org-b' }).expect(200);
  }
  assert.equal(transactions, 4);
});

test('a page still showing another organization deletes nothing', async () => {
  const other = { ...confirmed, organizationId: 'org-a' };
  for (const path of ['clear-sites', 'clear-history']) {
    await call('post', `/organization/${path}`, 'admin', { organizationId: 'org-a' }).expect(409);
    await call('post', `/organization/${path}`, 'admin', {}).expect(400);
  }
  await call('post', '/organization/reset', 'admin', other).expect(409);
  await call('post', '/organization/delete', 'principal', other).expect(409);
  assert.equal(transactions, 0);
});

test('the reset needs the right password and counts every attempt', async () => {
  await call('post', '/organization/reset', 'admin', { organizationId: 'org-b' }).expect(400);
  const wrong = { ...confirmed, password: 'mauvais' };
  const refused = await call('post', '/organization/reset', 'admin', wrong).expect(403);
  assert.equal(refused.body.message, 'Mot de passe incorrect.');
  assert.equal(transactions, 0);
  assert.deepEqual(attempts, [['enforce', 'confirm|ADMIN-org-b']]);

  await call('post', '/organization/reset', 'admin', confirmed).expect(200);
  assert.equal(transactions, 1);
  assert.equal(attempts.at(-1)[0], 'reset');
});

test('only the main owner deletes an organization, never the default one', async () => {
  await call('post', '/organization/delete', 'admin', confirmed).expect(403);
  await call('post', '/organization/delete', 'owner', confirmed).expect(403);
  const home = { ...confirmed, organizationId: 'legacy-default' };
  const refused = await call('post', '/organization/delete', 'home', home).expect(400);
  assert.match(refused.body.message, /par défaut/);
  await call('post', '/organization/delete', 'principal', { ...confirmed, password: 'x' }).expect(403);
  assert.equal(transactions, 0);
  await call('post', '/organization/delete', 'principal', confirmed).expect(200);
  assert.equal(transactions, 1);
});
