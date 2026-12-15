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
const { PrismaService } = require('../../dist/prisma/prisma.module');
const {
  WebhooksController,
  WebhookTokensController,
} = require('../../dist/webhooks/webhooks.controller');
const { WebhooksService } = require('../../dist/webhooks/webhooks.service');

// Base simulée : seules les opérations du webhook sont reproduites.
let tokens = [];
let organizations = {};
let cycleQueries = [];
const inOrganization = (where) => (token) =>
  token.organizationId === where.organizationId && (!where.id || token.id === where.id);
const prisma = {
  webhookToken: {
    findMany: async ({ where, select }) =>
      tokens
        .filter(inOrganization(where))
        .map((token) =>
          Object.fromEntries(Object.keys(select).map((key) => [key, token[key] ?? null])),
        ),
    count: async ({ where }) => tokens.filter(inOrganization(where)).length,
    create: async ({ data }) => {
      const token = { ...data, id: `t${tokens.length + 1}` };
      tokens.push(token);
      return { id: token.id, name: token.name, preview: token.preview };
    },
    deleteMany: async ({ where }) => {
      const kept = tokens.filter((token) => !inOrganization(where)(token));
      const count = tokens.length - kept.length;
      tokens = kept;
      return { count };
    },
    findUnique: async ({ where }) => {
      const token = tokens.find((item) => item.tokenHash === where.tokenHash);
      return token ? { id: token.id, organization: organizations[token.organizationId] } : null;
    },
    updateMany: async ({ where, data }) => {
      Object.assign(tokens.find((token) => token.id === where.id), data);
    },
  },
  notificationCycle: {
    findMany: async (query) => {
      cycleQueries.push(query);
      return [{ id: 'cycle-1', sites: [{ siteId: 's1', state: 'BROKEN' }] }];
    },
  },
};
const users = {
  'admin-a': { userId: 'u1', organizationId: 'org-a', role: 'ADMIN' },
  'admin-b': { userId: 'u2', organizationId: 'org-b', role: 'ADMIN' },
  'operator-a': { userId: 'u3', organizationId: 'org-a', role: 'OPERATOR' },
};

class WebhooksIntegrationModule {}
Module({
  controllers: [WebhooksController, WebhookTokensController],
  providers: [
    WebhooksService,
    { provide: PrismaService, useValue: prisma },
    { provide: AuthService, useValue: { authenticate: async (token) => users[token] ?? null } },
    { provide: ENV, useValue: { CORS_ORIGINS: 'http://localhost:5173' } },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})(WebhooksIntegrationModule);

let app;
before(async () => {
  app = await NestFactory.create(WebhooksIntegrationModule, { logger: false });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  await app.init();
});
after(() => app.close());
beforeEach(() => {
  tokens = [];
  cycleQueries = [];
  organizations = Object.fromEntries(
    ['org-a', 'org-b'].map((id) => [
      id,
      { id, name: id, isActive: true, webhookNotificationsEnabled: true },
    ]),
  );
});

const PATH = '/organization/webhook-tokens';
const admin = (method, path, session = 'admin-a') =>
  request(app.getHttpServer())[method](path).set('Cookie', `monitor_session=${session}`);
const call = (token) => {
  const post = request(app.getHttpServer()).post('/webhooks/notifications');
  return token ? post.set('Authorization', `Bearer ${token}`) : post;
};
const createToken = async () =>
  (await admin('post', PATH).send({ name: ' Supervision ' }).expect(201)).body;

test('only owners and administrators manage the tokens', async () => {
  for (const method of ['get', 'post']) {
    assert.equal((await admin(method, PATH, 'operator-a')).status, 403);
    assert.equal((await request(app.getHttpServer())[method](PATH)).status, 401);
  }
});

test('the token is shown once and only its digest is stored', async () => {
  const created = await createToken();
  assert.match(created.token, /^bwd_[\w-]{43}$/);
  assert.equal(created.name, 'Supervision');
  assert.ok(!JSON.stringify(tokens).includes(created.token));
  const listed = await admin('get', PATH).expect(200);
  assert.deepEqual(Object.keys(listed.body.data[0]).sort(), [
    'createdAt',
    'id',
    'lastUsedAt',
    'name',
    'preview',
  ]);
});

test('a program reads the last finished cycle of the organization of its token', async () => {
  const { token } = await createToken();
  const response = await call(token).expect(200);
  assert.equal(response.body.organization.id, 'org-a');
  assert.equal(response.body.cycles[0].sites[0].state, 'BROKEN');
  assert.deepEqual(cycleQueries[0].where, {
    organizationId: 'org-a',
    finishedAt: { not: null },
  });
  assert.equal(cycleQueries[0].take, 1);
  assert.ok(tokens[0].lastUsedAt instanceof Date);

  await call(token).send({ limit: 5 }).expect(200);
  assert.equal(cycleQueries[1].take, 5);
  await call(token).send({ limit: 51 }).expect(400);
  await call(token).send({ organizationId: 'org-b' }).expect(400);
});

test('missing, wrong and deleted tokens and inactive organizations are refused', async () => {
  const { id, token } = await createToken();
  await call().expect(401);
  await call('bwd_faux').expect(401);
  organizations['org-a'].isActive = false;
  await call(token).expect(401);
  organizations['org-a'].isActive = true;

  await admin('delete', `${PATH}/${id}`, 'admin-b').expect(404);
  await call(token).expect(200);
  await admin('delete', `${PATH}/${id}`).expect(200);
  await call(token).expect(401);
});

test('a disabled webhook returns nothing', async () => {
  const { token } = await createToken();
  organizations['org-a'].webhookNotificationsEnabled = false;
  const response = await call(token).expect(403);
  assert.match(response.body.message, /désactivées/);
  assert.equal(cycleQueries.length, 0);
});
