require('reflect-metadata');

const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const { Module, ValidationPipe } = require('@nestjs/common');
const { APP_GUARD, NestFactory } = require('@nestjs/core');
const { MembershipRole } = require('@prisma/client');
const request = require('supertest');
const { ApiController } = require('../../dist/api/api.controller');
const { ApiService } = require('../../dist/api/api.service');
const { AuthGuard } = require('../../dist/auth/auth.guard');
const { AuthService } = require('../../dist/auth/auth.service');
const { RolesGuard } = require('../../dist/auth/roles.guard');
const { ENV } = require('../../dist/config/env');

const authenticatedUsers = {
  'owner-token': {
    userId: 'owner-a',
    email: 'owner@example.test',
    membershipId: 'membership-owner-a',
    organizationId: 'org-a',
    organizationName: 'Organisation A',
    role: MembershipRole.OWNER,
    sessionId: 'session-owner-a',
  },
  'admin-token': {
    userId: 'admin-a',
    email: 'admin@example.test',
    membershipId: 'membership-admin-a',
    organizationId: 'org-a',
    organizationName: 'Organisation A',
    role: MembershipRole.ADMIN,
    sessionId: 'session-admin-a',
  },
  'viewer-token': {
    userId: 'viewer-a',
    email: 'viewer@example.test',
    membershipId: 'membership-viewer-a',
    organizationId: 'org-a',
    organizationName: 'Organisation A',
    role: MembershipRole.VIEWER,
    sessionId: 'session-viewer-a',
  },
};

const snapshotQueries = [];
const prisma = {
  siteCycleExport: {
    findMany: async (query) => {
      snapshotQueries.push(query);
      return [
        {
          siteId: 'site-a',
          siteName: 'Site A',
          siteState: 'BROKEN',
          completedAt: new Date('2026-12-14T10:00:00.000Z'),
          pages: [
            {
              siteUrlId: 'url-a',
              url: 'https://example.com/',
              label: null,
              pageState: 'BROKEN',
              checkId: 'check-a',
              checkedAt: '2026-12-14T10:00:00.000Z',
              verdict: 'BROKEN',
              incidentType: 'HTTP_ERROR',
              reason: 'HTTP 500',
              durationMs: 1200,
            },
          ],
        },
      ];
    },
  },
};
const apiService = new ApiService(prisma, {});
const authService = {
  authenticate: async (token) => authenticatedUsers[token] ?? null,
};

class OrganizationExportIntegrationModule {}
Module({
  controllers: [ApiController],
  providers: [
    { provide: ApiService, useValue: apiService },
    { provide: AuthService, useValue: authService },
    { provide: ENV, useValue: { CORS_ORIGINS: 'http://localhost:5173' } },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})(OrganizationExportIntegrationModule);

let app;
before(async () => {
  app = await NestFactory.create(OrganizationExportIntegrationModule, { logger: false });
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  await app.init();
});

after(async () => {
  await app.close();
});

beforeEach(() => {
  snapshotQueries.length = 0;
});

for (const [role, token] of [
  ['OWNER', 'owner-token'],
  ['ADMIN', 'admin-token'],
]) {
  test(`${role} can download the CSV scoped to the authenticated organization`, async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/organization/notifications.csv')
      .set('Cookie', `monitor_session=${token}`)
      .set('x-organization-id', 'org-b')
      .expect(200);

    assert.match(response.headers['content-type'], /text\/csv/);
    assert.match(
      response.headers['content-disposition'],
      /attachment; filename="notifications-org-a\.csv"/,
    );
    assert.match(response.text, /"site-a";"Site A";"BROKEN"/);
    assert.deepEqual(snapshotQueries[0].where, {
      site: { organizationId: 'org-a' },
    });
  });
}

test('VIEWER is denied before export data is queried', async () => {
  await request(app.getHttpServer())
    .get('/api/v1/organization/notifications.csv')
    .set('Cookie', 'monitor_session=viewer-token')
    .expect(403);

  assert.equal(snapshotQueries.length, 0);
});

test('unauthenticated requests are denied', async () => {
  await request(app.getHttpServer())
    .get('/api/v1/organization/notifications.csv')
    .expect(401);

  assert.equal(snapshotQueries.length, 0);
});
