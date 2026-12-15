import { Module } from '@nestjs/common';
import { QueueModule } from '../queues/queue.module';
import { ApiController } from './api.controller';
import { ApiService } from './api.service';

@Module({
  imports: [QueueModule],
  controllers: [ApiController],
  providers: [ApiService],
})
export class ApiModule {}
