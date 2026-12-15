import { Module } from '@nestjs/common';
import { QueueModule } from '../queues/queue.module';
import { ApiController } from './api.controller';
import { ApiService } from './api.service';
import { ImportController } from '../imports/import.controller';
import { ImportService } from '../imports/import.service';

@Module({
  imports: [QueueModule],
  controllers: [ApiController, ImportController],
  providers: [ApiService, ImportService],
})
export class ApiModule {}
