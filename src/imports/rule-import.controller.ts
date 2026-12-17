import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  StreamableFile,
  UploadedFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { MembershipRole } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { RateLimit } from '../rate-limit/rate-limit.decorator';
import { RuleImportDto } from './import.dto';
import { UploadTable, type UploadedTable } from './import-request';
import { ruleTemplateCsv } from './rule-candidates';
import { RuleImportService } from './rule-import.service';

@ApiTags('Import de règles')
@ApiCookieAuth('session')
@Roles(MembershipRole.OWNER, MembershipRole.ADMIN)
@Controller('rules/import')
export class RuleImportController {
  constructor(private readonly imports: RuleImportService) {}

  @Get('template')
  @ApiProduces('text/csv')
  @ApiOperation({ summary: 'Télécharger le modèle CSV des règles, avec deux exemples inactifs' })
  template(): StreamableFile {
    return new StreamableFile(Buffer.from(ruleTemplateCsv(), 'utf8'), {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="modele-regles.csv"',
    });
  }

  @Post()
  @HttpCode(200)
  @RateLimit('site-imports')
  @UploadTable()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
        sheet: { type: 'string' },
        updateExisting: { type: 'boolean' },
        dryRun: { type: 'boolean' },
      },
    },
  })
  @ApiOperation({ summary: 'Vérifier (dryRun) ou importer les règles d’un fichier CSV, XLS ou XLSX' })
  @ApiBadRequestResponse({ description: 'Fichier illisible ou colonnes invalides ; message en français.' })
  @ApiTooManyRequestsResponse({ description: 'Trop de requêtes ; voir l’en-tête Retry-After.' })
  importFile(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: UploadedTable | undefined,
    @Body() dto: RuleImportDto,
  ) {
    return this.imports.importFile(user, file?.buffer, dto);
  }
}
