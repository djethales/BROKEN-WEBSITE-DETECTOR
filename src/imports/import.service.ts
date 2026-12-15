import { randomUUID } from 'node:crypto';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { ENV, type Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.module';
import {
  evaluateCandidates,
  type AcceptedSite,
  type ImportCandidate,
  type RejectedRow,
} from './candidates';
import type { ApiImportDto, ApiPreviewDto, FileImportDto, FilePreviewDto } from './import.dto';
import { ImportError } from './import-error';
import { describePayload, payloadCandidates } from './json-payload';
import { fetchRemoteJson } from './remote-json';
import { previewTable, readTableFile, tableCandidates } from './table-file';

type Db = Pick<Prisma.TransactionClient, 'siteUrl'>;

export interface ImportReport {
  dryRun: boolean;
  total: number;
  /** Sites créés, ou à créer si dryRun. */
  accepted: number;
  invalid: number;
  duplicates: number;
  existing: number;
  /** Extraits limités pour l'affichage ; les compteurs portent sur toutes les lignes. */
  acceptedRows: AcceptedSite[];
  rejectedRows: RejectedRow[];
}

const MAX_ACCEPTED_ROWS = 20;
const MAX_REJECTED_ROWS = 200;

@Injectable()
export class ImportService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Pick<Env, 'IMPORT_ALLOW_PRIVATE_HOSTS'>,
  ) {}

  previewFile(file: Buffer | undefined, dto: FilePreviewDto) {
    return this.run(async () =>
      previewTable(await readTableFile(this.requireFile(file), dto.sheet), dto.hasHeader),
    );
  }

  importFile(user: AuthenticatedUser, file: Buffer | undefined, dto: FileImportDto) {
    return this.run(async () => {
      const table = await readTableFile(this.requireFile(file), dto.sheet);
      return this.importCandidates(user, tableCandidates(table, dto), dto.dryRun ?? false);
    });
  }

  previewApi(dto: ApiPreviewDto) {
    return this.run(async () => ({ roots: describePayload(await this.fetch(dto)) }));
  }

  importApi(user: AuthenticatedUser, dto: ApiImportDto) {
    return this.run(async () =>
      this.importCandidates(
        user,
        payloadCandidates(await this.fetch(dto), dto),
        dto.dryRun ?? false,
      ),
    );
  }

  private async importCandidates(
    user: AuthenticatedUser,
    candidates: ImportCandidate[],
    dryRun: boolean,
  ): Promise<ImportReport> {
    const { organizationId } = user;
    if (dryRun) {
      const existing = await this.existingUrls(this.prisma, organizationId);
      return this.report(candidates, evaluateCandidates(candidates, existing), true);
    }
    const result = await this.prisma.$transaction(
      async (tx: Prisma.TransactionClient) => {
        // Deux imports simultanés (double clic) ne doivent pas créer les sites deux fois.
        await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${organizationId} FOR UPDATE`;
        const evaluated = evaluateCandidates(
          candidates,
          await this.existingUrls(tx, organizationId),
        );
        const sites = evaluated.accepted.map((site) => ({ ...site, id: randomUUID() }));
        // Même forme qu'une création manuelle : la synchronisation ne touche pas ces sites.
        await tx.site.createMany({
          data: sites.map((site) => ({
            id: site.id,
            organizationId,
            externalId: `api-${site.id}`,
            name: site.name,
            url: site.url,
            clientName: site.clientName,
            sourceStatus: 'manual',
          })),
        });
        await tx.siteUrl.createMany({
          data: sites.map((site) => ({
            siteId: site.id,
            organizationId,
            url: site.url,
            isPrimary: true,
            origin: 'MANUAL' as const,
          })),
        });
        return evaluated;
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
    return this.report(candidates, result, false);
  }

  private async existingUrls(db: Db, organizationId: string): Promise<string[]> {
    const pages = await db.siteUrl.findMany({ where: { organizationId }, select: { url: true } });
    return pages.map((page) => page.url);
  }

  private report(
    candidates: ImportCandidate[],
    { accepted, rejected }: { accepted: AcceptedSite[]; rejected: RejectedRow[] },
    dryRun: boolean,
  ): ImportReport {
    const count = (code: RejectedRow['code']) =>
      rejected.filter((row) => row.code === code).length;
    return {
      dryRun,
      total: candidates.length,
      accepted: accepted.length,
      invalid: count('INVALID'),
      duplicates: count('DUPLICATE'),
      existing: count('EXISTING'),
      acceptedRows: accepted.slice(0, MAX_ACCEPTED_ROWS),
      rejectedRows: rejected.slice(0, MAX_REJECTED_ROWS),
    };
  }

  private fetch(dto: ApiPreviewDto): Promise<unknown> {
    return fetchRemoteJson({
      url: dto.url,
      headerName: dto.headerName,
      headerValue: dto.headerValue,
      allowPrivateHosts: this.env.IMPORT_ALLOW_PRIVATE_HOSTS,
    });
  }

  private requireFile(file: Buffer | undefined): Buffer {
    if (!file?.length) {
      throw new ImportError('Choisissez un fichier CSV, XLS ou XLSX non vide.');
    }
    return file;
  }

  private async run<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      throw error instanceof ImportError ? new BadRequestException(error.message) : error;
    }
  }
}
