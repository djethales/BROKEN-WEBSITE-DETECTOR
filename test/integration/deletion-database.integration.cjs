require('reflect-metadata');

// Suppressions sur une vraie base PostgreSQL, vide et migrée, réservée aux tests :
// TEST_DATABASE_URL=postgresql://… node --test test/integration/deletion-database.integration.cjs
const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const { Logger } = require('@nestjs/common');
const { PrismaClient } = require('@prisma/client');
const { CollectorService } = require('../../dist/agents/collector/collector.service');
const { DeletionService } = require('../../dist/deletion/deletion.service');
const { StateMachineService } = require('../../dist/orchestrator/state-machine.service');

const url = process.env.TEST_DATABASE_URL;
const options = { skip: url ? false : 'TEST_DATABASE_URL absent' };
const HOME = 'legacy-default';
Logger.overrideLogger(false);

let prisma;
let deletion;
const admin = { userId: 'admin', organizationId: 'b', role: 'ADMIN', isPlatformOwner: false };
const owner = { userId: 'owner', organizationId: 'b', role: 'OWNER', isPlatformOwner: true };

before(async () => {
  if (!url) return;
  prisma = new PrismaClient({ datasourceUrl: url });
  const others = await prisma.user.count({ where: { NOT: { email: { endsWith: '@deletion.test' } } } });
  assert.equal(others, 0, 'cette base contient de vrais comptes : test refusé');
  deletion = new DeletionService(prisma);
});
after(() => prisma?.$disconnect());

async function createSite(organizationId, id, manual = false) {
  const url = `https://${id}.test/`;
  await prisma.site.create({
    data: {
      id,
      organizationId,
      externalId: manual ? `api-${id}` : id,
      sourceStatus: manual ? 'manual' : 'live',
      name: id,
      url,
      currentState: 'BROKEN',
      lastCheckedAt: new Date(),
      urls: { create: { id: `${id}-p`, url, isPrimary: true, currentState: 'BROKEN' } },
      noise: { create: { signature: 'n', source: 'console', sampleText: 'n' } },
    },
  });
  const check = await prisma.check.create({
    data: {
      siteId: id, siteUrlId: `${id}-p`, viewport: 'desktop', durationMs: 1,
      navigation: {}, entries: [], dom: {}, verdict: 'BROKEN', incidentType: 'HTTP_ERROR',
    },
  });
  const checks = { firstCheckId: check.id, lastCheckId: check.id, type: 'HTTP_ERROR' };
  await prisma.incident.create({
    data: { siteId: id, ...checks, pages: { create: { siteUrlId: `${id}-p`, ...checks } } },
  });
  await prisma.siteCycleExport.create({
    data: { siteId: id, siteName: id, siteState: 'BROKEN', pages: [] },
  });
}

const member = (organizationId, userId, role) =>
  prisma.membership.create({
    data: { id: `${userId}-${organizationId}`, organizationId, userId, role },
  });

beforeEach(async () => {
  if (!url) return;
  await prisma.$executeRawUnsafe('TRUNCATE "Organization", "User" CASCADE');
  for (const id of [HOME, 'b']) {
    await prisma.organization.create({ data: { id, name: id, slug: id, maxUrlsPerSite: 3 } });
  }
  for (const id of ['owner', 'admin', 'shared']) {
    await prisma.user.create({ data: { id, email: `${id}@deletion.test`, passwordHash: 'x' } });
  }
  await member(HOME, 'owner', 'OWNER');
  await member(HOME, 'shared', 'VIEWER');
  await member('b', 'owner', 'OWNER');
  await member('b', 'admin', 'ADMIN');
  await member('b', 'shared', 'VIEWER');
  for (const membershipId of ['owner-b', 'admin-b']) {
    const expiresAt = new Date(Date.now() + 1e7);
    await prisma.session.create({ data: { id: membershipId, membershipId, tokenHash: membershipId, expiresAt } });
  }
  await createSite(HOME, 'home1');
  await createSite('b', 's1');
  await createSite('b', 's2', true);
  for (const status of ['COMPLETED', 'RUNNING']) {
    await prisma.manualRun.create({
      data: { organizationId: 'b', requestedByMembershipId: 'admin-b', kind: 'SITE', status },
    });
  }
  await prisma.notificationCycle.create({
    data: {
      organizationId: 'b', pageIds: ['s1-p', 's2-p'], pendingPageIds: [], finishedAt: new Date(),
      sites: [{ siteId: 's1' }, { siteId: 's2' }],
    },
  });
  await prisma.notificationCycle.create({
    data: { organizationId: 'b', pageIds: ['s1-p'], pendingPageIds: ['s1-p'] },
  });
  await prisma.errorRule.create({
    data: { organizationId: 'b', ruleId: 'r', description: 'r', source: 'console', verdict: 'BROKEN' },
  });
  await prisma.webhookToken.create({ data: { organizationId: 'b', name: 't', tokenHash: 't', preview: 't' } });
  await prisma.notificationEmail.create({ data: { organizationId: 'b', email: 'x@deletion.test' } });
});

const inB = { site: { organizationId: 'b' } };
const counts = async (where) => [
  await prisma.check.count({ where }),
  await prisma.incident.count({ where }),
  await prisma.siteCycleExport.count({ where }),
];
const homeIsIntact = async () => {
  assert.deepEqual(await counts({ siteId: 'home1' }), [1, 1, 1]);
  assert.equal((await prisma.site.findUnique({ where: { id: 'home1' } })).currentState, 'BROKEN');
};
const collector = (...ids) => {
  const service = new CollectorService({ SITES_FIELD_MAP: {}, SOURCE_STATUS_MAP: {} }, prisma);
  const sites = ids.map((externalId) => ({
    externalId, name: externalId, url: `https://${externalId}.test/`, clientName: null,
    sourceStatus: 'live', metadata: {}, criticality: 0, alertEmails: [], urls: [], rejectedUrls: [],
  }));
  return (id) => service.syncOrganization({ id, maxUrlsPerSite: 10 }, { sites, skipped: [] });
};

test('a deleted site disappears and the source does not bring it back', options, async () => {
  assert.deepEqual(await deletion.deleteSite(admin, 's1'), { sites: 1, incidents: 1, checks: 1 });
  assert.deepEqual(await counts({ siteId: 's1' }), [0, 0, 0]);
  assert.deepEqual(await counts({ siteId: 's2' }), [1, 1, 1]);
  const cycle = await prisma.notificationCycle.findFirst({ where: { finishedAt: { not: null } } });
  assert.deepEqual(cycle.sites, [{ siteId: 's2' }]);

  const sync = collector('s1', 's3');
  assert.equal((await sync('b')).upserted, 1);
  const sites = await prisma.site.findMany({ where: { organizationId: 'b' }, orderBy: { name: 'asc' } });
  assert.deepEqual(sites.map((site) => site.name), ['s2', 's3']);
  // L'autre organisation reçoit toujours ce site.
  assert.equal((await sync(HOME)).upserted, 2);

  await assert.rejects(deletion.deleteSite(admin, 'home1'), /introuvable/);
  await assert.rejects(deletion.clearSiteHistory(admin, 'home1'), /introuvable/);
});

test('a manual site leaves no trace for the synchronization', options, async () => {
  await deletion.deleteSite(admin, 's2');
  assert.equal(await prisma.deletedSite.count(), 0);
});

test('clearing the history of one site keeps the site and the others', options, async () => {
  await prisma.site.update({ where: { id: 's1' }, data: { currentState: 'MAINTENANCE' } });
  await deletion.clearSiteHistory(admin, 's1');
  assert.deepEqual(await counts({ siteId: 's1' }), [0, 0, 0]);
  assert.deepEqual(await counts({ siteId: 's2' }), [1, 1, 1]);
  const site = await prisma.site.findUnique({ where: { id: 's1' }, include: { urls: true, noise: true } });
  assert.equal(site.currentState, 'MAINTENANCE');
  assert.equal(site.lastCheckedAt, null);
  assert.equal(site.urls[0].currentState, 'UNKNOWN');
  assert.equal(site.noise.length, 1);
  await homeIsIntact();
});

test('clearing all histories keeps the sites and the runs in progress', options, async () => {
  await deletion.clearHistory(admin, 'b');
  assert.deepEqual(await counts(inB), [0, 0, 0]);
  const sites = await prisma.site.findMany({ where: { organizationId: 'b' } });
  assert.deepEqual(sites.map((site) => site.currentState), ['UNKNOWN', 'UNKNOWN']);
  const runs = await prisma.manualRun.findMany();
  assert.deepEqual(runs.map((run) => run.status), ['RUNNING']);
  const cycles = await prisma.notificationCycle.findMany();
  assert.deepEqual(cycles.map((cycle) => cycle.finishedAt), [null]);
  await homeIsIntact();
});

test('emptying the list removes every site of this organization only', options, async () => {
  assert.equal((await deletion.clearSites(admin, 'b')).sites, 2);
  assert.equal(await prisma.site.count({ where: { organizationId: 'b' } }), 0);
  assert.equal((await collector('s1')('b')).upserted, 0);
  assert.equal(await prisma.errorRule.count(), 1);
  await homeIsIntact();
});

test('a reset keeps only the members and lets the source sites return', options, async () => {
  await deletion.deleteSite(admin, 's1');
  await deletion.resetOrganization(admin, 'b');
  for (const model of ['site', 'manualRun', 'notificationCycle', 'errorRule', 'webhookToken', 'notificationEmail', 'deletedSite']) {
    assert.equal(await prisma[model].count({ where: { organizationId: 'b' } }), 0, model);
  }
  assert.equal(await prisma.membership.count({ where: { organizationId: 'b' } }), 3);
  assert.equal(await prisma.session.count(), 2);
  assert.equal((await prisma.organization.findUnique({ where: { id: 'b' } })).maxUrlsPerSite, 10);
  assert.equal((await prisma.organization.findUnique({ where: { id: HOME } })).maxUrlsPerSite, 3);
  assert.equal((await collector('s1')('b')).upserted, 1);
  await homeIsIntact();
});

test('deleting an organization removes its own users and keeps the owner connected', options, async () => {
  const result = await deletion.deleteOrganization(owner, 'b');
  assert.deepEqual(result, { users: 1, organizationId: HOME });
  assert.deepEqual((await prisma.organization.findMany()).map(({ id }) => id), [HOME]);
  assert.deepEqual((await prisma.user.findMany({ orderBy: { id: 'asc' } })).map(({ id }) => id), ['owner', 'shared']);
  const sessions = await prisma.session.findMany();
  assert.deepEqual(sessions.map(({ id, membershipId }) => [id, membershipId]), [['owner-b', `owner-${HOME}`]]);
  assert.equal((await collector('s1')('b')).upserted, 0);
  await homeIsIntact();
});

test('a synchronization and checks running meanwhile bring nothing back', options, async () => {
  const machine = new StateMachineService(prisma, { publish: async () => 0 });
  const check = await prisma.check.create({
    data: {
      siteId: 's1', siteUrlId: 's1-p', viewport: 'desktop', durationMs: 1,
      navigation: {}, entries: [], dom: {}, verdict: 'BROKEN', incidentType: 'HTTP_ERROR',
    },
  });
  const sync = collector('s1');
  const results = await Promise.allSettled([
    machine.apply(check.id), sync('b'), deletion.clearSites(admin, 'b'), sync('b'), machine.apply(check.id),
  ]);
  assert.equal(results[2].status, 'fulfilled', String(results[2].reason));
  assert.equal(results[1].status, 'fulfilled', String(results[1].reason));
  assert.equal(results[3].status, 'fulfilled', String(results[3].reason));
  assert.equal(await prisma.site.count({ where: { organizationId: 'b' } }), 0);
  assert.deepEqual(await counts(inB), [0, 0, 0]);
});
