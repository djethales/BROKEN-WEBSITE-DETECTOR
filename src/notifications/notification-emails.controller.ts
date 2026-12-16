import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { MembershipRole } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { AddNotificationEmailDto, UpdateNotificationEmailDto } from './notification-emails.dto';
import { NotificationEmailsService } from './notification-emails.service';

@ApiTags('Notifications')
@ApiCookieAuth('session')
@Roles(MembershipRole.OWNER, MembershipRole.ADMIN)
@Controller('organization/notification-emails')
export class NotificationEmailsController {
  constructor(private readonly emails: NotificationEmailsService) {}

  @Get()
  @ApiOperation({
    summary: 'Destinataires des courriels d’incident',
    description: 'L’adresse de l’administrateur est la première, avec l’identifiant « admin ».',
  })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.emails.list(user);
  }

  @Post()
  @ApiOperation({ summary: 'Ajouter un destinataire' })
  add(@CurrentUser() user: AuthenticatedUser, @Body() dto: AddNotificationEmailDto) {
    return this.emails.add(user, dto.email);
  }

  @Patch(':emailId')
  @ApiOperation({ summary: 'Activer ou désactiver un destinataire, administrateur compris' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('emailId') emailId: string,
    @Body() dto: UpdateNotificationEmailDto,
  ) {
    return this.emails.setActive(user, emailId, dto.isActive);
  }

  @Delete(':emailId')
  @ApiOperation({ summary: 'Supprimer un destinataire ; impossible pour « admin »' })
  remove(@CurrentUser() user: AuthenticatedUser, @Param('emailId') emailId: string) {
    return this.emails.remove(user, emailId);
  }
}
