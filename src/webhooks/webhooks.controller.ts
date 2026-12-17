import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { MembershipRole } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { Public } from '../auth/public.decorator';
import { Roles } from '../auth/roles.decorator';
import { RateLimit } from '../rate-limit/rate-limit.decorator';
import { CreateWebhookTokenDto, WebhookNotificationsDto } from './webhooks.dto';
import { WebhooksService } from './webhooks.service';

@ApiTags('Webhook')
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  // Sans session : le jeton de l'organisation est vérifié par le service.
  @Public()
  @RateLimit('webhook')
  @Post('notifications')
  @HttpCode(200)
  @ApiBearerAuth('webhook')
  @ApiOperation({
    summary: 'Historique des notifications des sites du dernier cycle terminé',
    description:
      'Pour les programmes externes. En-tête « Authorization: Bearer <jeton> », avec un jeton ' +
      'créé dans les paramètres de l’organisation. cycles est vide tant qu’aucun cycle n’est ' +
      'terminé.',
  })
  @ApiUnauthorizedResponse({ description: 'Jeton absent ou invalide.' })
  @ApiForbiddenResponse({ description: 'Notifications par webhook désactivées.' })
  @ApiTooManyRequestsResponse({ description: 'Trop de requêtes ; voir l’en-tête Retry-After.' })
  notifications(
    @Headers('authorization') authorization: string | undefined,
    @Body() dto: WebhookNotificationsDto,
  ) {
    return this.webhooks.recentNotifications(authorization, dto?.limit ?? 1);
  }
}

@ApiTags('Webhook')
@ApiCookieAuth('session')
@Roles(MembershipRole.OWNER, MembershipRole.ADMIN)
@Controller('organization/webhook-tokens')
export class WebhookTokensController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Get()
  @ApiOperation({ summary: 'Jetons du webhook, sans leur valeur' })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.webhooks.listTokens(user);
  }

  @Post()
  @ApiOperation({ summary: 'Créer un jeton ; sa valeur n’est renvoyée qu’une fois' })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateWebhookTokenDto) {
    return this.webhooks.createToken(user, dto.name);
  }

  @Delete(':tokenId')
  @ApiOperation({ summary: 'Supprimer un jeton ; il cesse aussitôt de fonctionner' })
  remove(@CurrentUser() user: AuthenticatedUser, @Param('tokenId') tokenId: string) {
    return this.webhooks.deleteToken(user, tokenId);
  }
}
