import { Module } from '@nestjs/common';
import { AppModule } from './app.module';
import {
  DueSitesProcessor,
  InspectionProcessor,
  NotificationProcessor,
  SyncSitesProcessor,
} from './workers/processors';
import { IncidentDigestService } from './notifications/incident-digest.service';
import { MonitoringScheduler } from './workers/monitoring.scheduler';
import { NotificationCycleService } from './workers/notification-cycles.service';
import { SiteHistoryService } from './workers/site-history';

@Module({
  imports: [AppModule],
  providers: [
    MonitoringScheduler,
    SyncSitesProcessor,
    DueSitesProcessor,
    InspectionProcessor,
    NotificationProcessor,
    SiteHistoryService,
    NotificationCycleService,
    IncidentDigestService,
  ],
})
export class WorkerModule {}
