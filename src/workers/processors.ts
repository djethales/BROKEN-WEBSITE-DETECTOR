import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { INCIDENT_LABELS, type IncidentType } from '../common/types';
import { toJson } from '../common/json';
import { ENV, type Env, getEnv } from '../config/env';
import { CollectorService } from '../agents/collector/collector.service';
import { InspectorService } from '../agents/inspector/inspector.service';
import { MailService } from '../mail/mail.module';
import { PrismaService } from '../prisma/prisma.module';
import { StateMachineService } from '../orchestrator/state-machine.service';
import { evaluateCheck, mergeAnalyses } from '../rules/evaluate';
import { RulesService } from '../rules/rules.service';
import {
  defaultJobOptions,
  QUEUE_BATCH,
  QUEUE_INSPECT,
  QUEUE_NOTIFY,
  QUEUE_SYNC,
} from '../queues/queues';
import { markManualRunStarted, recordManualRunPage } from './manual-run-progress';
import { MonitoringScheduler } from './monitoring.scheduler';
import { NotificationCycleService } from './notification-cycles.service';
import { SiteHistoryService } from './site-history';
import type { Job, Queue } from 'bullmq';

interface InspectJobData {
  /** Absent pour les anciens jobs « inspect-site » : URL principale du site. */
  siteUrlId?: string;
  siteId: string;
  organizationId: string;
  manualRunId?: string;
  /** Cycle de notification suivi pour le webhook. */
  cycleId?: string;
}

interface NotificationJobData {
  incidentId: string;
  kind: 'open' | 'resolve';
}

@Processor(QUEUE_SYNC)
export class SyncSitesProcessor extends WorkerHost {
  private readonly logger = new Logger(SyncSitesProcessor.name);

  constructor(
    private readonly collector: CollectorService,
    @InjectQueue(QUEUE_BATCH) private readonly batchQueue: Queue,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name !== 'sync-sites') {
      throw new Error(`Job de synchronisation inconnu : ${job.name}`);
    }
    const result = await this.collector.sync();
    this.logger.log(result, 'synchronisation des sites terminée');
    await this.batchQueue.add('enqueue-due-sites', {}, defaultJobOptions);
    return result;
  }
}

@Processor(QUEUE_BATCH)
export class DueSitesProcessor extends WorkerHost {
  constructor(private readonly scheduler: MonitoringScheduler) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name !== 'enqueue-due-sites') {
      throw new Error(`Job de planification inconnu : ${job.name}`);
    }
    return this.scheduler.enqueueDueSites();
  }
}

@Processor(QUEUE_INSPECT, { concurrency: getEnv().INSPECT_CONCURRENCY })
export class InspectionProcessor extends WorkerHost {
  private readonly logger = new Logger(InspectionProcessor.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly inspector: InspectorService,
    private readonly rules: RulesService,
    private readonly stateMachine: StateMachineService,
    private readonly siteHistory: SiteHistoryService,
    private readonly cycles: NotificationCycleService,
  ) {
    super();
  }

  async process(job: Job<InspectJobData>): Promise<{ checkId?: string; skipped?: boolean }> {
    const data = job.data;
    const validName = job.name === 'inspect-url' || job.name === 'inspect-site';
    if (
      !validName ||
      !data?.siteId ||
      !data.organizationId ||
      (job.name === 'inspect-url' && !data.siteUrlId)
    ) {
      throw new Error('Données de job d’inspection invalides');
    }
    try {
      if (data.manualRunId) {
        await markManualRunStarted(this.prisma, data.manualRunId, data.organizationId);
      }
      const result = await this.inspectPage(data);
      await this.recordProgress(data, 'completed');
      return result;
    } catch (error) {
      const attempts = job.opts.attempts ?? 1;
      if (job.attemptsMade + 1 >= attempts) {
        await this.recordProgress(data, 'failed');
      }
      throw error;
    }
  }

  private async inspectPage(data: InspectJobData): Promise<{ checkId?: string; skipped?: boolean }> {
    const page = await this.prisma.siteUrl.findFirst({
      where: {
        siteId: data.siteId,
        organizationId: data.organizationId,
        ...(data.siteUrlId ? { id: data.siteUrlId } : { isPrimary: true }),
      },
      select: {
        id: true,
        url: true,
        monitoringEnabled: true,
        site: { select: { id: true, monitoringEnabled: true, currentState: true } },
      },
    });
    if (
      !page ||
      !page.monitoringEnabled ||
      !page.site.monitoringEnabled ||
      page.site.currentState === 'MAINTENANCE'
    ) {
      return { skipped: true };
    }

    const [inspection, knownNoise, rules] = await Promise.all([
      this.inspector.inspect(page.url),
      this.prisma.knownNoise.findMany({
        where: { siteId: page.site.id, isActive: true },
        select: { signature: true },
      }),
      this.rules.getRulesFor(data.organizationId),
    ]);
    const noiseSignatures = new Set(knownNoise.map((item) => item.signature));
    const analyses = inspection.captures.map((capture) =>
      evaluateCheck({
        entries: capture.entries,
        dom: capture.dom,
        navigation: capture.navigation,
        noiseSignatures,
        rules,
        visibleTextMinLength: this.env.VISIBLE_TEXT_MIN_LENGTH,
        ignoredThirdPartyDomains: this.env.IGNORED_THIRD_PARTY_DOMAINS,
        unknownThirdPartyPolicy: this.env.UNKNOWN_THIRD_PARTY_POLICY,
      }),
    );
    const analysis = mergeAnalyses(analyses);
    const check = await this.prisma.check.create({
      data: {
        siteId: page.site.id,
        siteUrlId: page.id,
        viewport: inspection.captures.map((capture) => capture.viewport).join(','),
        durationMs: inspection.durationMs,
        navigation: toJson(
          inspection.captures.map((capture) => ({
            viewport: capture.viewport,
            ...capture.navigation,
          })),
        ),
        entries: toJson(
          inspection.captures.map((capture) => ({
            viewport: capture.viewport,
            entries: capture.entries,
          })),
        ),
        dom: toJson(
          inspection.captures.map((capture) => ({
            viewport: capture.viewport,
            ...capture.dom,
          })),
        ),
        matchedRules: toJson(analysis.matchedRules),
        verdict: analysis.verdict,
        verdictSource: 'RULES',
        incidentType: analysis.incidentType,
        reason: analysis.reason,
      },
    });

    await this.stateMachine.apply(check.id);
    await this.siteHistory.captureCompletedCycle(page.site.id);
    this.logger.log(
      { siteId: page.site.id, siteUrlId: page.id, checkId: check.id, verdict: analysis.verdict },
      'contrôle terminé',
    );
    return { checkId: check.id };
  }

  /** La progression ne doit jamais relancer une inspection déjà faite. */
  private async recordProgress(data: InspectJobData, outcome: 'completed' | 'failed'): Promise<void> {
    if (data.cycleId && data.siteUrlId) {
      await this.cycles.completePage(data.cycleId, data.siteUrlId);
    }
    if (!data.manualRunId) {
      return;
    }
    try {
      await recordManualRunPage(this.prisma, data.manualRunId, data.organizationId, outcome);
    } catch (error) {
      this.logger.error(
        { manualRunId: data.manualRunId, error: String(error) },
        'progression de l’exécution manuelle non enregistrée',
      );
    }
  }
}

@Processor(QUEUE_NOTIFY)
export class NotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationProcessor.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {
    super();
  }

  async process(job: Job<NotificationJobData>): Promise<void> {
    if (
      job.name !== 'notify' ||
      !job.data?.incidentId ||
      (job.data.kind !== 'open' && job.data.kind !== 'resolve')
    ) {
      throw new Error('Données de notification invalides');
    }
    const incident = await this.prisma.incident.findUnique({
      where: { id: job.data.incidentId },
      include: {
        site: { include: { organization: { select: { emailNotificationsEnabled: true } } } },
        lastCheck: true,
        pages: {
          orderBy: { openedAt: 'asc' },
          include: { siteUrl: { select: { url: true, label: true } } },
        },
      },
    });
    if (!incident) {
      throw new Error(`Incident introuvable : ${job.data.incidentId}`);
    }
    if (!incident.site.organization.emailNotificationsEnabled) {
      this.logger.log(
        { incidentId: incident.id, kind: job.data.kind },
        'notification par courriel désactivée pour cette organisation',
      );
      return;
    }

    const recipients = incident.site.alertEmails.length
      ? [...new Set(incident.site.alertEmails)]
      : [this.env.ADMIN_ALERT_EMAIL];
    const resolved = job.data.kind === 'resolve';
    const check = incident.lastCheck;
    const incidentType: IncidentType = incident.type;
    const pageLines = incident.pages.length
      ? incident.pages.map((page) => {
          const label = page.siteUrl.label ? ` (${page.siteUrl.label})` : '';
          const status = page.resolvedAt ? 'rétablie' : 'en panne';
          return `- ${page.siteUrl.url}${label} : ${INCIDENT_LABELS[page.type]}, ${status}`;
        })
      : [`- ${incident.site.url}`];
    await this.mail.send({
      to: recipients,
      subject: `[Monitor] ${resolved ? 'Site rétabli' : 'Incident'} : ${incident.site.name}`,
      text: [
        `Site : ${incident.site.name}`,
        `Incident : ${INCIDENT_LABELS[incidentType]}`,
        `Pages touchées :`,
        ...pageLines,
        `État : ${resolved ? 'résolu' : 'ouvert'}`,
        `Détail : ${check.reason ?? 'Aucun détail disponible.'}`,
        `Date du contrôle : ${check.startedAt.toISOString()}`,
      ].join('\n'),
    });

    await this.prisma.incident.update({
      where: { id: incident.id },
      data: resolved ? { notifiedResolvedAt: new Date() } : { notifiedOpenAt: new Date() },
    });
    this.logger.log({ incidentId: incident.id, kind: job.data.kind }, 'notification envoyée');
  }
}
