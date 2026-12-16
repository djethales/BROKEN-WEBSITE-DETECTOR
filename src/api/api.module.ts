import { Module } from '@nestjs/common';
import { QueueModule } from '../queues/queue.module';
import { ApiController } from './api.controller';
import { ApiService } from './api.service';
import { ImportController } from '../imports/import.controller';
import { ImportService } from '../imports/import.service';
import { RuleImportController } from '../imports/rule-import.controller';
import { RuleImportService } from '../imports/rule-import.service';
import { NotificationEmailsController } from '../notifications/notification-emails.controller';
import { NotificationEmailsService } from '../notifications/notification-emails.service';
import { WebhooksController, WebhookTokensController } from '../webhooks/webhooks.controller';
import { WebhooksService } from '../webhooks/webhooks.service';

@Module({
  imports: [QueueModule],
  controllers: [
    ApiController,
    ImportController,
    RuleImportController,
    WebhooksController,
    WebhookTokensController,
    NotificationEmailsController,
  ],
  providers: [ApiService, ImportService, RuleImportService, WebhooksService, NotificationEmailsService],
})
export class ApiModule {}
