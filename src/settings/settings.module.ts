import { Global, Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module';
import { AppSettingsService } from './app-settings.service';
import { SettingsController } from './settings.controller';

@Global()
@Module({
  imports: [MailModule],
  controllers: [SettingsController],
  providers: [AppSettingsService],
  exports: [AppSettingsService],
})
export class SettingsModule {}
