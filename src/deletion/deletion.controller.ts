import { Body, Controller, Delete, HttpCode, Param, Post, Res } from '@nestjs/common';
import { ApiCookieAuth, ApiForbiddenResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { MembershipRole } from '@prisma/client';
import type { Response } from 'express';
import { AuthService } from '../auth/auth.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import { ConfirmOrganizationDto, ConfirmWithPasswordDto } from './deletion.dto';
import { DeletionService } from './deletion.service';

@ApiTags('Suppressions définitives')
@ApiCookieAuth('session')
@ApiForbiddenResponse({ description: 'Rôle insuffisant ou mot de passe incorrect.' })
@Roles(MembershipRole.OWNER, MembershipRole.ADMIN)
@Controller()
export class DeletionController {
  constructor(
    private readonly deletion: DeletionService,
    private readonly auth: AuthService,
    private readonly limiter: RateLimitService,
  ) {}

  @Delete('sites/:siteId/permanent')
  @ApiOperation({
    summary: 'Supprimer définitivement un site et son historique',
    description: 'Un site venant de la source n’est pas recréé par la synchronisation.',
  })
  deleteSite(@CurrentUser() user: AuthenticatedUser, @Param('siteId') siteId: string) {
    return this.deletion.deleteSite(user, siteId);
  }

  @Delete('sites/:siteId/history')
  @ApiOperation({ summary: 'Effacer les contrôles et les incidents d’un site' })
  clearSiteHistory(@CurrentUser() user: AuthenticatedUser, @Param('siteId') siteId: string) {
    return this.deletion.clearSiteHistory(user, siteId);
  }

  @Post('organization/clear-sites')
  @HttpCode(200)
  @ApiOperation({ summary: 'Supprimer tous les sites de l’organisation et leur historique' })
  clearSites(@CurrentUser() user: AuthenticatedUser, @Body() dto: ConfirmOrganizationDto) {
    return this.deletion.clearSites(user, dto.organizationId);
  }

  @Post('organization/clear-history')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Effacer les contrôles, incidents et exécutions terminées de l’organisation',
  })
  clearHistory(@CurrentUser() user: AuthenticatedUser, @Body() dto: ConfirmOrganizationDto) {
    return this.deletion.clearHistory(user, dto.organizationId);
  }

  @Post('organization/reset')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Réinitialiser toutes les données de l’organisation',
    description:
      'Sites, historiques, règles, jetons et destinataires sont supprimés ; les réglages reprennent leur valeur de départ. Les membres restent.',
  })
  async resetOrganization(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ConfirmWithPasswordDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.confirmPassword(user, dto.password, response);
    return this.deletion.resetOrganization(user, dto.organizationId);
  }

  @Post('organization/delete')
  @HttpCode(200)
  @Roles(MembershipRole.OWNER)
  @ApiOperation({
    summary: 'Supprimer l’organisation, ses données et ses utilisateurs',
    description:
      'Réservé au propriétaire ; impossible pour l’organisation par défaut. Une personne membre d’une autre organisation garde son compte.',
  })
  async deleteOrganization(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ConfirmWithPasswordDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.deletion.assertOrganizationDeletable(user, dto.organizationId);
    await this.confirmPassword(user, dto.password, response);
    return this.deletion.deleteOrganization(user, dto.organizationId);
  }

  /** Les essais sont comptés avant la vérification, comme à la connexion. */
  private async confirmPassword(
    user: AuthenticatedUser,
    password: string,
    response: Response,
  ): Promise<void> {
    const identity = `confirm|${user.userId}`;
    await this.limiter.enforce('login-failures', identity, response);
    await this.auth.confirmPassword(user, password);
    await this.limiter.reset('login-failures', identity);
  }
}
