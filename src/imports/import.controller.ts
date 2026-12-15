import {
  Body,
  Controller,
  HttpCode,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { MembershipRole } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { RateLimit } from '../rate-limit/rate-limit.decorator';
import { ApiImportDto, ApiPreviewDto, FileImportDto, FilePreviewDto } from './import.dto';
import { MAX_IMPORT_BYTES } from './import-error';
import { ImportService } from './import.service';

interface UploadedTable {
  buffer: Buffer;
}

const UploadTable = () =>
  UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_BYTES, files: 1 } }));

const fileProperties = {
  file: { type: 'string', format: 'binary' },
  sheet: { type: 'string' },
  hasHeader: { type: 'boolean' },
};

@ApiTags('Import de sites')
@ApiCookieAuth('session')
@ApiBadRequestResponse({ description: 'Source illisible ou choix invalide ; message en français.' })
@ApiTooManyRequestsResponse({ description: 'Trop de requêtes ; voir l’en-tête Retry-After.' })
@Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.OPERATOR)
@RateLimit('site-imports')
@Controller('sites/import')
export class ImportController {
  constructor(private readonly imports: ImportService) {}

  @Post('file/preview')
  @HttpCode(200)
  @UploadTable()
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['file'], properties: fileProperties } })
  @ApiOperation({ summary: 'Détecter le type d’un fichier CSV, XLS ou XLSX et lister ses colonnes' })
  previewFile(@UploadedFile() file: UploadedTable | undefined, @Body() dto: FilePreviewDto) {
    return this.imports.previewFile(file?.buffer, dto);
  }

  @Post('file')
  @HttpCode(200)
  @UploadTable()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'urlColumn'],
      properties: {
        ...fileProperties,
        urlColumn: { type: 'integer' },
        nameColumn: { type: 'integer' },
        clientNameColumn: { type: 'integer' },
        dryRun: { type: 'boolean' },
      },
    },
  })
  @ApiOperation({ summary: 'Vérifier (dryRun) ou importer les sites d’un fichier' })
  importFile(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: UploadedTable | undefined,
    @Body() dto: FileImportDto,
  ) {
    return this.imports.importFile(user, file?.buffer, dto);
  }

  @Post('api/preview')
  @HttpCode(200)
  @ApiOperation({ summary: 'Appeler une API externe et lister les listes et propriétés trouvées' })
  previewApi(@Body() dto: ApiPreviewDto) {
    return this.imports.previewApi(dto);
  }

  @Post('api')
  @HttpCode(200)
  @ApiOperation({ summary: 'Vérifier (dryRun) ou importer les sites d’une API externe' })
  importApi(@CurrentUser() user: AuthenticatedUser, @Body() dto: ApiImportDto) {
    return this.imports.importApi(user, dto);
  }
}
