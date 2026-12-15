import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { MembershipRole } from '@prisma/client';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { RateLimit } from '../rate-limit/rate-limit.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  AddMemberDto,
  CheckQueryDto,
  CreateOrganizationDto,
  CreateRuleDto,
  CreateSiteDto,
  IncidentQueryDto,
  ManualBatchRunDto,
  ManualRunQueryDto,
  ManualSiteRunDto,
  PaginationDto,
  RuleQueryDto,
  SiteQueryDto,
  SiteUrlInputDto,
  UpdateMemberDto,
  UpdateOrganizationDto,
  UpdateRuleDto,
  UpdateSiteDto,
  UpdateSiteUrlDto,
} from './api.dto';
import { ApiService } from './api.service';

const ADMIN_ROLES = [MembershipRole.OWNER, MembershipRole.ADMIN];
const WRITE_ROLES = [...ADMIN_ROLES, MembershipRole.OPERATOR];

@ApiTags('API métier')
@ApiCookieAuth('session')
@ApiTooManyRequestsResponse({ description: 'Trop de requêtes ; voir l’en-tête Retry-After.' })
@Controller()
export class ApiController {
  constructor(private readonly api: ApiService) {}

  @Get('dashboard')
  @ApiOperation({ summary: 'Indicateurs réels de l’organisation' })
  dashboard(@CurrentUser() user: AuthenticatedUser) {
    return this.api.dashboard(user);
  }

  @Get('sites')
  listSites(@CurrentUser() user: AuthenticatedUser, @Query() query: SiteQueryDto) {
    return this.api.listSites(user, query);
  }

  @Post('sites')
  @Roles(...WRITE_ROLES)
  createSite(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateSiteDto) {
    return this.api.createSite(user, dto);
  }

  @Get('sites/:siteId')
  getSite(@CurrentUser() user: AuthenticatedUser, @Param('siteId') siteId: string) {
    return this.api.getSite(user, siteId);
  }

  @Patch('sites/:siteId')
  @Roles(...WRITE_ROLES)
  updateSite(
    @CurrentUser() user: AuthenticatedUser,
    @Param('siteId') siteId: string,
    @Body() dto: UpdateSiteDto,
  ) {
    return this.api.updateSite(user, siteId, dto);
  }

  @Delete('sites/:siteId')
  @Roles(...WRITE_ROLES)
  @HttpCode(200)
  deactivateSite(@CurrentUser() user: AuthenticatedUser, @Param('siteId') siteId: string) {
    return this.api.deactivateSite(user, siteId);
  }

  @Get('sites/:siteId/urls')
  @ApiOperation({ summary: 'Pages du site, actives et désactivées (la principale en premier)' })
  listSiteUrls(@CurrentUser() user: AuthenticatedUser, @Param('siteId') siteId: string) {
    return this.api.listSiteUrls(user, siteId);
  }

  @Post('sites/:siteId/urls')
  @Roles(...WRITE_ROLES)
  @ApiOperation({
    summary: 'Ajouter une page au site',
    description:
      'Même hôte exact que l’URL principale, dans la limite maxUrlsPerSite de l’organisation. ' +
      'La page est d’origine MANUAL : la synchronisation ne la modifie jamais.',
  })
  addSiteUrl(
    @CurrentUser() user: AuthenticatedUser,
    @Param('siteId') siteId: string,
    @Body() dto: SiteUrlInputDto,
  ) {
    return this.api.addSiteUrl(user, siteId, dto);
  }

  @Patch('sites/:siteId/urls/:siteUrlId')
  @Roles(...WRITE_ROLES)
  @ApiOperation({
    summary: 'Modifier le libellé ou réactiver/désactiver une page',
    description:
      'Une page secondaire modifiée à la main passe en origine MANUAL. ' +
      'La page principale ne peut pas être désactivée.',
  })
  updateSiteUrl(
    @CurrentUser() user: AuthenticatedUser,
    @Param('siteId') siteId: string,
    @Param('siteUrlId') siteUrlId: string,
    @Body() dto: UpdateSiteUrlDto,
  ) {
    return this.api.updateSiteUrl(user, siteId, siteUrlId, dto);
  }

  @Delete('sites/:siteId/urls/:siteUrlId')
  @Roles(...WRITE_ROLES)
  @HttpCode(200)
  @ApiOperation({ summary: 'Désactiver une page (jamais supprimée)' })
  deactivateSiteUrl(
    @CurrentUser() user: AuthenticatedUser,
    @Param('siteId') siteId: string,
    @Param('siteUrlId') siteUrlId: string,
  ) {
    return this.api.deactivateSiteUrl(user, siteId, siteUrlId);
  }

  @Get('sites/:siteId/checks')
  listSiteChecks(
    @CurrentUser() user: AuthenticatedUser,
    @Param('siteId') siteId: string,
    @Query() query: CheckQueryDto,
  ) {
    query.siteId = siteId;
    return this.api.listChecks(user, query);
  }

  @Get('checks')
  listChecks(@CurrentUser() user: AuthenticatedUser, @Query() query: CheckQueryDto) {
    return this.api.listChecks(user, query);
  }

  @Get('checks/:checkId')
  getCheck(@CurrentUser() user: AuthenticatedUser, @Param('checkId') checkId: string) {
    return this.api.getCheck(user, checkId);
  }

  @Get('incidents')
  listIncidents(@CurrentUser() user: AuthenticatedUser, @Query() query: IncidentQueryDto) {
    return this.api.listIncidents(user, query);
  }

  @Get('incidents/:incidentId')
  getIncident(
    @CurrentUser() user: AuthenticatedUser,
    @Param('incidentId') incidentId: string,
  ) {
    return this.api.getIncident(user, incidentId);
  }

  @Post('incidents/:incidentId/resolve')
  @Roles(...WRITE_ROLES)
  resolveIncident(
    @CurrentUser() user: AuthenticatedUser,
    @Param('incidentId') incidentId: string,
  ) {
    return this.api.resolveIncident(user, incidentId);
  }

  @Get('rules')
  listRules(@CurrentUser() user: AuthenticatedUser, @Query() query: RuleQueryDto) {
    return this.api.listRules(user, query);
  }

  @Post('rules')
  @Roles(...ADMIN_ROLES)
  createRule(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateRuleDto) {
    return this.api.createRule(user, dto);
  }

  @Get('rules/:ruleId')
  getRule(@CurrentUser() user: AuthenticatedUser, @Param('ruleId') ruleId: string) {
    return this.api.getRule(user, ruleId);
  }

  @Patch('rules/:ruleId')
  @Roles(...ADMIN_ROLES)
  updateRule(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ruleId') ruleId: string,
    @Body() dto: UpdateRuleDto,
  ) {
    return this.api.updateRule(user, ruleId, dto);
  }

  @Delete('rules/:ruleId')
  @Roles(...ADMIN_ROLES)
  @HttpCode(200)
  deleteRule(@CurrentUser() user: AuthenticatedUser, @Param('ruleId') ruleId: string) {
    return this.api.deleteRule(user, ruleId);
  }

  @Get('organization')
  getOrganization(@CurrentUser() user: AuthenticatedUser) {
    return this.api.getOrganization(user);
  }

  @Get('organization/notifications.csv')
  @Roles(...ADMIN_ROLES)
  @ApiProduces('text/csv')
  @ApiOperation({
    summary: 'Exporter l’historique CSV des contrôles de l’organisation',
    description: 'Téléchargement réservé aux rôles OWNER et ADMIN.',
  })
  async exportOrganizationNotificationsCsv(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<StreamableFile> {
    const csv = await this.api.exportOrganizationSiteHistoryCsv(user);
    return new StreamableFile(Buffer.from(csv, 'utf8'), {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="notifications-${user.organizationId}.csv"`,
    });
  }

  @Patch('organization')
  @Roles(...ADMIN_ROLES)
  @ApiOperation({
    summary: 'Modifier les paramètres de l’organisation',
    description:
      'Permet de modifier les limites de surveillance, la fréquence des contrôles et le seuil d’échecs.',
  })
  updateOrganization(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateOrganizationDto,
  ) {
    return this.api.updateOrganization(user, dto);
  }

  @Post('organizations')
  @Roles(MembershipRole.OWNER)
  createOrganization(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateOrganizationDto,
  ) {
    return this.api.createOrganization(user, dto);
  }

  @Get('members')
  listMembers(@CurrentUser() user: AuthenticatedUser, @Query() query: PaginationDto) {
    return this.api.listMembers(user, query);
  }

  @Post('members')
  @Roles(...ADMIN_ROLES)
  createMember(@CurrentUser() user: AuthenticatedUser, @Body() dto: AddMemberDto) {
    return this.api.addMember(user, dto);
  }

  @Patch('members/:membershipId')
  @Roles(MembershipRole.OWNER)
  updateMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('membershipId') membershipId: string,
    @Body() dto: UpdateMemberDto,
  ) {
    return this.api.updateMember(user, membershipId, dto);
  }

  @Delete('members/:membershipId')
  @Roles(...ADMIN_ROLES)
  @HttpCode(200)
  deleteMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('membershipId') membershipId: string,
  ) {
    return this.api.removeMember(user, membershipId);
  }

  @Post('runs/site')
  @RateLimit('manual-runs')
  @Roles(...WRITE_ROLES)
  createSiteRun(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ManualSiteRunDto,
    @Headers('idempotency-key') idempotencyKey: string,
  ) {
    return this.api.createManualRun(user, [dto.siteId], idempotencyKey);
  }

  @Post('runs/batch')
  @RateLimit('manual-runs')
  @Roles(...WRITE_ROLES)
  createBatchRun(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ManualBatchRunDto,
    @Headers('idempotency-key') idempotencyKey: string,
  ) {
    return this.api.createManualRun(user, dto.siteIds, idempotencyKey);
  }

  @Get('runs')
  listRuns(@CurrentUser() user: AuthenticatedUser, @Query() query: ManualRunQueryDto) {
    return this.api.listManualRuns(user, query);
  }

  @Get('runs/:runId')
  getRun(@CurrentUser() user: AuthenticatedUser, @Param('runId') runId: string) {
    return this.api.getManualRun(user, runId);
  }
}
