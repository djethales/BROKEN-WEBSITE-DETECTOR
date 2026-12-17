import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IncidentType, MembershipRole, SiteState, Verdict } from '@prisma/client';
import {
  SITE_URL_MAX_LENGTH,
  SITE_URL_MESSAGE,
  SITE_URL_OPTIONS,
} from '../sites/site-url.validation';

export class PaginationDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 25;

  get skip(): number {
    return (this.page - 1) * this.pageSize;
  }
}

export class SiteQueryDto extends PaginationDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @IsOptional()
  @IsEnum(SiteState)
  state?: SiteState;

  @IsOptional()
  @IsIn(['true', 'false'])
  monitoringEnabled?: string;
}

export class SiteUrlInputDto {
  @ApiProperty({ example: 'https://www.exemple.fr/contact', description: 'Même hôte exact que l’URL principale.' })
  @IsUrl(SITE_URL_OPTIONS, { message: SITE_URL_MESSAGE })
  @MaxLength(SITE_URL_MAX_LENGTH)
  url!: string;

  @ApiPropertyOptional({ example: 'Contact', maxLength: 120 })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  label?: string;
}

export class UpdateSiteUrlDto {
  @ApiPropertyOptional({ example: 'Contact', nullable: true, description: 'null efface le libellé.' })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  label?: string | null;

  @ApiPropertyOptional({ description: 'false désactive la page, true la réactive.' })
  @IsOptional()
  @IsBoolean()
  monitoringEnabled?: boolean;
}

export class CreateSiteDto {
  @IsString()
  @Length(1, 120)
  name!: string;

  @IsUrl(SITE_URL_OPTIONS, { message: SITE_URL_MESSAGE })
  @MaxLength(SITE_URL_MAX_LENGTH)
  url!: string;

  @ApiPropertyOptional({
    type: [SiteUrlInputDto],
    description: 'Pages supplémentaires, dans la limite maxUrlsPerSite de l’organisation.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => SiteUrlInputDto)
  urls?: SiteUrlInputDto[];

  @IsOptional()
  @IsString()
  @MaxLength(120)
  clientName?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  criticality?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsEmail({}, { each: true })
  alertEmails?: string[];
}

export class UpdateSiteDto {
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @IsOptional()
  @IsUrl(SITE_URL_OPTIONS, { message: SITE_URL_MESSAGE })
  @MaxLength(SITE_URL_MAX_LENGTH)
  url?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  clientName?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  criticality?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsEmail({}, { each: true })
  alertEmails?: string[];

  @IsOptional()
  @IsBoolean()
  monitoringEnabled?: boolean;
}

export class CheckQueryDto extends PaginationDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  siteId?: string;

  @IsOptional()
  @IsEnum(Verdict)
  verdict?: Verdict;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  from?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  to?: string;
}

export class IncidentQueryDto extends PaginationDto {
  @IsOptional()
  @IsIn(['open', 'resolved'])
  status?: 'open' | 'resolved';

  @IsOptional()
  @IsEnum(IncidentType)
  type?: IncidentType;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  siteId?: string;
}

export class RuleQueryDto extends PaginationDto {
  @IsOptional()
  @IsIn(['true', 'false'])
  isActive?: string;
}

export class CreateRuleDto {
  @IsString()
  @Length(1, 80)
  ruleId!: string;

  @IsString()
  @Length(1, 300)
  description!: string;

  @IsIn(['console', 'pageerror', 'network', 'dom', '*'])
  source!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  resourceType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  urlMatch?: string;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  textMatch?: string;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  statusMatch?: string;

  @IsOptional()
  @IsBoolean()
  firstPartyOnly?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  minCount?: number;

  @IsOptional()
  @IsIn(['visibleTextTooShort', 'stylesheetsDeclaredButEmpty'])
  domCheck?: string;

  @IsIn(['IGNORE', 'DOUBTFUL', 'BROKEN'])
  verdict!: string;

  @IsOptional()
  @IsEnum(IncidentType)
  incidentType?: IncidentType;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateRuleDto {
  @IsOptional()
  @IsString()
  @Length(1, 300)
  description?: string;

  @IsOptional()
  @IsIn(['console', 'pageerror', 'network', 'dom', '*'])
  source?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  resourceType?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  urlMatch?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  textMatch?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  statusMatch?: string | null;

  @IsOptional()
  @IsBoolean()
  firstPartyOnly?: boolean | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  minCount?: number | null;

  @IsOptional()
  @IsIn(['visibleTextTooShort', 'stylesheetsDeclaredButEmpty'])
  domCheck?: string | null;

  @IsOptional()
  @IsIn(['IGNORE', 'DOUBTFUL', 'BROKEN'])
  verdict?: string;

  @IsOptional()
  @IsEnum(IncidentType)
  incidentType?: IncidentType | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateOrganizationDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, description: 'Nombre maximal de pages actives par site.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  maxUrlsPerSite?: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 100,
    description: 'Nombre maximal de sites distincts sélectionnés par passage de planification.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(100)
  maxSitesPerCycle?: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 10080,
    description: 'Délai normal entre deux contrôles, en minutes (1 à 10080).',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(10080)
  checkIntervalMinutes?: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 1440,
    description: 'Délai avant une nouvelle vérification après un premier échec, en minutes.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(1440)
  recheckDelayMinutes?: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 10,
    description: 'Nombre d’échecs consécutifs avant de confirmer un site cassé.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(10)
  failureThreshold?: number;

  @ApiPropertyOptional({ description: 'Envoyer un courriel à l’ouverture et à la fin d’un incident.' })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  emailNotificationsEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Permettre la lecture par POST /webhooks/notifications.' })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  webhookNotificationsEnabled?: boolean;
}

export class CreateOrganizationDto {
  @IsString()
  @Length(1, 120)
  name!: string;

  @IsString()
  @Length(3, 63)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: 'Le nom court accepte des lettres minuscules, des chiffres et des tirets.',
  })
  slug!: string;
}

export class AddMemberDto {
  @IsEmail({}, { message: 'L’adresse courriel n’est pas valide.' })
  @MaxLength(320)
  email!: string;

  @IsOptional()
  @IsString()
  @MinLength(12, { message: 'Le mot de passe doit contenir au moins 12 caractères.' })
  @MaxLength(128)
  password?: string;

  @IsIn([MembershipRole.ADMIN, MembershipRole.OPERATOR, MembershipRole.VIEWER])
  role!: MembershipRole;
}

export class UpdateMemberDto {
  @IsEnum(MembershipRole)
  role!: MembershipRole;
}

export class ManualSiteRunDto {
  @IsString()
  @Length(1, 64)
  siteId!: string;
}

export class ManualBatchRunDto {
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @Length(1, 64, { each: true })
  siteIds!: string[];
}

export class ManualRunQueryDto extends PaginationDto {
  @IsOptional()
  @IsIn(['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED'])
  status?: string;
}
