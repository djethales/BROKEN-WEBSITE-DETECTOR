require('reflect-metadata');

const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { Global, Module, ValidationPipe } = require('@nestjs/common');
const { APP_GUARD, NestFactory } = require('@nestjs/core');
const request = require('supertest');

const base = {
  DATABASE_URL: 'postgresql://monitor@localhost:5432/monitor',
  REDIS_URL: 'redis://localhost:6379',
  SITES_ENDPOINT_URL: 'https://sites.example.test',
  MONITOR_TOKEN: 'a-valid-monitor-token',
  ADMIN_ALERT_EMAIL: 'admin@example.test',
  MAIL_PROVIDER: 'disabled',
  SETTINGS_SECRET: 's'.repeat(32),
};
const { AuthGuard } = require('../../dist/auth/auth.guard');
const { AuthService } = require('../../dist/auth/auth.service');
const { ENV, envSchema } = require('../../dist/config/env');
const { PrismaService } = require('../../dist/prisma/prisma.module');
const { SettingsModule } = require('../../dist/settings/settings.module');

// Base simulée : seule la table des paramètres est reproduite.
const rows = new Map();
const prisma = {
  appSetting: {
    findMany: async () => [...rows].map(([key, value]) => ({ key, value })),
    upsert: ({ where, update }) => rows.set(where.key, update.value),
    deleteMany: ({ where }) => rows.delete(where.key),
  },
  $transaction: async (operations) => operations,
};
const users = {
  principal: { userId: 'u1', email: 'chef@example.test', role: 'OWNER', isPlatformOwner: true },
  owner: { userId: 'u2', role: 'OWNER', isPlatformOwner: false },
  admin: { userId: 'u3', role: 'ADMIN', isPlatformOwner: false },
};

class SharedModule {}
Global()(SharedModule);
const shared = [
  { provide: ENV, useFactory: () => envSchema.parse(base) },
  { provide: PrismaService, useValue: prisma },
];
Module({ providers: shared, exports: [ENV, PrismaService] })(SharedModule);

class SettingsIntegrationModule {}
Module({
  imports: [SharedModule, SettingsModule],
  providers: [
    { provide: AuthService, useValue: { authenticate: async (token) => users[token] ?? null } },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})(SettingsIntegrationModule);

let app;
before(async () => {
  app = await NestFactory.create(SettingsIntegrationModule, { logger: false });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  await app.init();
});
after(() => app.close());

const call = (method, path, user) => {
  const sent = request(app.getHttpServer())[method](path);
  return user ? sent.set('Cookie', `monitor_session=${user}`) : sent;
};

test('only the owner of the default organization reaches the settings', async () => {
  for (const [method, path] of [
    ['get', '/settings'],
    ['patch', '/settings'],
    ['post', '/settings/test-mail'],
  ]) {
    await call(method, path).expect(401);
    await call(method, path, 'owner').expect(403);
    await call(method, path, 'admin').expect(403);
  }
  await call('get', '/settings', 'principal').expect(200);
});

test('a saved value is used at once and a secret never comes back', async () => {
  const refused = await call('post', '/settings/test-mail', 'principal').expect(502);
  assert.match(refused.body.message, /pas configuré/);

  const values = { MAIL_PROVIDER: 'smtp', SMTP_HOST: '127.0.0.1', SMTP_PORT: '1', SMTP_PASSWORD: 'Secret-42' };
  const saved = await call('patch', '/settings', 'principal').send({ values }).expect(200);
  assert.ok(!saved.text.includes('Secret-42'));
  assert.ok(!rows.get('SMTP_PASSWORD').includes('Secret-42'));
  const failed = await call('post', '/settings/test-mail', 'principal').expect(502);
  assert.match(failed.body.message, /ECONNREFUSED/);

  await call('patch', '/settings', 'principal').send({ values: 'x' }).expect(400);
  await call('patch', '/settings', 'principal').send({ values: { REDIS_URL: 'x' } }).expect(400);
});
