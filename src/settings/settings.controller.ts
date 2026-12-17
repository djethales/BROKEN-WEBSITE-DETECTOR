import {
  BadGatewayException,
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth, ApiForbiddenResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { MailService } from '../mail/mail.module';
import { AppSettingsService } from './app-settings.service';
import { PlatformOwnerGuard } from './platform-owner.guard';
import { UpdateSettingsDto } from './settings.dto';

@ApiTags('Paramètres généraux')
@ApiCookieAuth('session')
@ApiForbiddenResponse({ description: 'Réservé au propriétaire de l’organisation par défaut.' })
@UseGuards(PlatformOwnerGuard)
@Controller('settings')
export class SettingsController {
  constructor(
    private readonly settings: AppSettingsService,
    private readonly mail: MailService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Paramètres généraux, sans la valeur des secrets' })
  list() {
    return this.settings.list();
  }

  @Patch()
  @ApiOperation({
    summary: 'Modifier des paramètres généraux',
    description: 'Appliqués aussitôt par l’API et en 15 secondes environ par le worker.',
  })
  update(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateSettingsDto) {
    return this.settings.update(user, dto.values);
  }

  @Post('test-mail')
  @HttpCode(200)
  @ApiOperation({ summary: 'Envoyer un courriel d’essai à l’utilisateur connecté' })
  async testMail(@CurrentUser() user: AuthenticatedUser) {
    try {
      await this.mail.send({
        to: [user.email],
        subject: '[Monitor] Courriel d’essai',
        text: 'L’envoi des courriels de Broken Website Detector fonctionne.',
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'erreur inconnue';
      throw new BadGatewayException(`Le courriel n’est pas parti : ${reason.slice(0, 300)}`);
    }
    return { sentTo: user.email };
  }
}
