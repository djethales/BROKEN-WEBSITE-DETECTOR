import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { ENV, type Env } from '../config/env';
import { IncidentDigestService } from '../notifications/incident-digest.service';
import { PrismaService } from '../prisma/prisma.module';
import { AppSettingsService } from '../settings/app-settings.service';
import {
  defaultJobOptions,
  QUEUE_BATCH,
  QUEUE_INSPECT,
  QUEUE_SYNC,
} from '../queues/queues';
import { dispatchDuePages, isCyclePageQueued, type DuePage } from './dispatch-due-sites';
import { NotificationCycleService } from './notification-cycles.service';

type SchedulerEnv = Pick<Env, 'SYNC_INTERVAL_CRON' | 'BATCH_INTERVAL_CRON'>;

@Injectable()
export class MonitoringScheduler implements OnModuleInit {
  private readonly logger = new Logger(MonitoringScheduler.name);

  constructor(
    @Inject(ENV) private readonly env: SchedulerEnv,
    private readonly prisma: PrismaService,
    @InjectQueue(QUEUE_SYNC) private readonly syncQueue: Queue,
    @InjectQueue(QUEUE_BATCH) private readonly batchQueue: Queue,
    @InjectQueue(QUEUE_INSPECT) private readonly inspectQueue: Queue,
    private readonly cycles: NotificationCycleService,
    private readonly digests: IncidentDigestService,
    private readonly settings: AppSettingsService,
  ) {}

  async onModuleInit(): Promise<void> {
    // Les fréquences réglées dans l'interface doivent être connues avant la planification.
    await this.settings.refreshSafely();
    await this.schedule();
    let current = this.frequencies();
    this.settings.onChange(async () => {
      if (this.frequencies() !== current) {
        await this.schedule();
        current = this.frequencies();
      }
    });
  }

  private frequencies(): string {
    return `${this.env.SYNC_INTERVAL_CRON}|${this.env.BATCH_INTERVAL_CRON}`;
  }

  private async schedule(): Promise<void> {
    await Promise.all([
      this.syncQueue.upsertJobScheduler(
        'sites-sync',
        { pattern: this.env.SYNC_INTERVAL_CRON, immediately: true },
        { name: 'sync-sites', data: {}, opts: defaultJobOptions },
      ),
      this.batchQueue.upsertJobScheduler(
        'due-sites',
        { pattern: this.env.BATCH_INTERVAL_CRON, immediately: true },
        { name: 'enqueue-due-sites', data: {}, opts: defaultJobOptions },
      ),
    ]);
    this.logger.log('Planification de la synchronisation et des contrôles activée');
  }

  async enqueueDueSites(): Promise<{ queued: number; skipped: number }> {
    await this.cycles.closeAbandoned((pageId, cycleId) =>
      isCyclePageQueued(this.inspectQueue, pageId, cycleId),
    );
    await this.digests.sendPending();
    const now = new Date();
    const pages = await this.prisma.$queryRaw<DuePage[]>`
      WITH due_sites AS (
        SELECT
          page."organizationId",
          page."siteId",
          MIN(page."nextCheckAt") AS "firstDueAt"
        FROM "SiteUrl" AS page
        INNER JOIN "Site" AS site
          ON site."id" = page."siteId"
          AND site."organizationId" = page."organizationId"
        WHERE page."monitoringEnabled" = true
          AND page."nextCheckAt" <= ${now}
          AND site."monitoringEnabled" = true
          AND site."currentState" <> 'MAINTENANCE'
        GROUP BY page."organizationId", page."siteId"
      ),
      ranked_sites AS (
        SELECT
          due."organizationId",
          due."siteId",
          organization."maxSitesPerCycle",
          ROW_NUMBER() OVER (
            PARTITION BY due."organizationId"
            ORDER BY due."firstDueAt", due."siteId"
          ) AS "siteRank"
        FROM due_sites AS due
        INNER JOIN "Organization" AS organization
          ON organization."id" = due."organizationId"
      )
      SELECT page."id", page."siteId", page."organizationId"
      FROM "SiteUrl" AS page
      INNER JOIN ranked_sites AS selected
        ON selected."organizationId" = page."organizationId"
        AND selected."siteId" = page."siteId"
      INNER JOIN "Site" AS site
        ON site."id" = page."siteId"
        AND site."organizationId" = page."organizationId"
      WHERE selected."siteRank" <= selected."maxSitesPerCycle"
        AND page."monitoringEnabled" = true
        AND page."nextCheckAt" <= ${now}
        AND site."monitoringEnabled" = true
        AND site."currentState" <> 'MAINTENANCE'
      ORDER BY page."organizationId", page."nextCheckAt", page."id"
    `;

    const result = await dispatchDuePages(
      pages,
      {
        getJob: (jobId) => this.inspectQueue.getJob(jobId),
        add: (jobId, page, cycleId) =>
          this.inspectQueue.add(
            'inspect-url',
            {
              siteUrlId: page.id,
              siteId: page.siteId,
              organizationId: page.organizationId,
              ...(cycleId ? { cycleId } : {}),
            },
            { ...defaultJobOptions, jobId },
          ),
      },
      (ready) => this.cycles.open(ready),
    );
    const { queued, skipped } = result;
    this.logger.log({ queued, skipped }, 'contrôles planifiés');
    return result;
  }
}
