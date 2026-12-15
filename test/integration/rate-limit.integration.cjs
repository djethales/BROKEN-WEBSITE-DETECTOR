require('reflect-metadata');

const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const { Module, UnauthorizedException, ValidationPipe } = require('@nestjs/common');
const { APP_GUARD, NestFactory } = require('@nestjs/core');
const request = require('supertest');
const { ApiController } = require('../../dist/api/api.controller');
const { ApiService } = require('../../dist/api/api.service');
const { AuthController } = require('../../dist/auth/auth.controller');
const { AuthGuard } = require('../../dist/auth/auth.guard');
const { AuthService } = require('../../dist/auth/auth.service');
const { RolesGuard } = require('../../dist/auth/roles.guard');
const { ENV } = require('../../dist/config/env');
const { RateLimitGuard } = require('../../dist/rate-limit/rate-limit.guard');
const { RateLimitService } = require('../../dist/rate-limit/rate-limit.service');
const { REDIS } = require('../../dist/redis/redis.module');

// Redis simulé : seul le comptage est reproduit, pas l'expiration.
const counters = new Map();
const redis = {
  status: 'ready',
  eval: async (_script, _keys, key, windowMs) => {
    counters.set(key, (counters.get(key) ?? 0) + 1);
    return [counters.get(key), windowMs];
  },
  del: async (key) => counters.delete(key),
};
const users = Object.fromEntries(
  [
    ['operator-a', 'org-a', 'OPERATOR'],
    ['operator-a2', 'org-a', 'OPERATOR'],
    ['viewer-a', 'org-a', 'VIEWER'],
    ['operator-b', 'org-b', 'OPERATOR'],
  ].map(([userId, organizationId, role]) => [userId, { userId, organizationId, role }]),
);
const authService = {
  authenticate: async (token) => users[token] ?? null,
  login: async (_email, password) => {
    if (password !== 'correct-password') {
      throw new UnauthorizedException('Adresse courriel ou mot de passe invalide.');
    }
    return { token: 'token', expiresAt: new Date(), user: {} };
  },
  requestPasswordReset: async () => undefined,
};
const env = {
  CORS_ORIGINS: 'http://localhost:5173',
  AUTH_SESSION_TTL_HOURS: 12,
  NODE_ENV: 'test',
  RATE_LIMIT_AUTH_WINDOW_MINUTES: 15,
  RATE_LIMIT_LOGIN_FAILURES: 5,
  RATE_LIMIT_LOGIN_PER_IP: 30,
  RATE_LIMIT_PASSWORD_RESET_PER_IP: 5,
  RATE_LIMIT_RUNS_PER_MINUTE: 10,
  RATE_LIMIT_IMPORTS_PER_MINUTE: 20,
  RATE_LIMIT_USER_PER_MINUTE: 20,
};

class RateLimitIntegrationModule {}
Module({
  controllers: [AuthController, ApiController],
  providers: [
    { provide: ApiService, useValue: { createManualRun: async () => ({}), listManualRuns: async () => ({}) } },
    { provide: AuthService, useValue: authService },
    { provide: ENV, useValue: env },
    { provide: REDIS, useValue: redis },
    RateLimitService,
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
})(RateLimitIntegrationModule);

let app;
before(async () => {
  app = await NestFactory.create(RateLimitIntegrationModule, { logger: false });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  // Le client de test (boucle locale) joue le rôle du proxy de confiance.
  app.set('trust proxy', ['127.0.0.1', '::1']);
  await app.listen(0, '127.0.0.1');
});
after(() => app.close());
beforeEach(() => counters.clear());

const login = (password, email = 'a@example.test', ip = '203.0.113.1') =>
  request(app.getHttpServer())
    .post('/auth/login')
    .set('X-Forwarded-For', ip)
    .send({ email, password });
const run = (token) =>
  request(app.getHttpServer())
    .post('/runs/site')
    .set('Cookie', `monitor_session=${token}`)
    .set('Idempotency-Key', 'test-key-1')
    .send({ siteId: 'site-1' });
async function repeat(count, send) {
  const statuses = [];
  for (let index = 0; index < count; index += 1) statuses.push((await send(index)).status);
  return statuses;
}

test('the sixth failed login is refused, even with the correct password', async () => {
  assert.deepEqual(await repeat(5, () => login('wrong-password')), Array(5).fill(401));
  const blocked = await login('correct-password', 'A@example.test');
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers['retry-after'], '900');
  assert.match(blocked.body.message, /Trop de tentatives/);
  assert.equal((await login('wrong-password', 'b@example.test')).status, 401);
  assert.equal((await login('wrong-password', 'a@example.test', '203.0.113.2')).status, 401);
});

test('simultaneous attempts cannot exceed the failure limit', async () => {
  const responses = await Promise.all(Array.from({ length: 12 }, () => login('wrong-password')));
  assert.equal(responses.filter(({ status }) => status === 401).length, 5);
});

test('a successful login resets the failure counter', async () => {
  await repeat(4, () => login('wrong-password'));
  assert.ok((await login('correct-password')).status < 300);
  assert.deepEqual(await repeat(5, () => login('wrong-password')), Array(5).fill(401));
});

test('one IP cannot try more than 30 logins across accounts', async () => {
  const statuses = await repeat(31, (index) => login('wrong-password', `u${index}@example.test`));
  assert.equal(statuses[29], 401);
  assert.equal(statuses[30], 429);
});

test('password reset requests are limited by IP', async () => {
  const statuses = await repeat(6, () =>
    request(app.getHttpServer()).post('/auth/forgot-password').send({ email: 'a@example.test' }),
  );
  assert.ok(statuses.slice(0, 5).every((status) => status < 300));
  assert.equal(statuses[5], 429);
});

test('manual runs are limited per organization and refused roles do not use the quota', async () => {
  assert.deepEqual(await repeat(5, () => run('viewer-a')), Array(5).fill(403));
  const statuses = await repeat(10, (index) => run(index % 2 ? 'operator-a' : 'operator-a2'));
  assert.ok(!statuses.includes(429) && !statuses.includes(403), String(statuses));
  assert.equal((await run('operator-a')).status, 429);
  assert.notEqual((await run('operator-b')).status, 429);
});

test('authenticated routes are limited per user', async () => {
  const list = (token) =>
    request(app.getHttpServer()).get('/runs').set('Cookie', `monitor_session=${token}`);
  const statuses = await repeat(21, () => list('viewer-a'));
  assert.equal(statuses[19], 200);
  assert.equal(statuses[20], 429);
  assert.equal((await list('operator-a')).status, 200);
});
