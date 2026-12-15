import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.module';
import type { ErrorRule } from '../rules/rules.schema';
import type { RuleImportDto } from './import.dto';
import { explainImportErrors, requireFile } from './import-request';
import { evaluateRuleTable, type AcceptedRule, type RejectedRule } from './rule-candidates';
import { readTableFile, type TableFile } from './table-file';

export interface RuleImportReport {
  dryRun: boolean;
  sheets: string[];
  sheet: string | null;
  total: number;
  /** Règles créées et mises à jour, ou à créer et à mettre à jour si dryRun. */
  created: number;
  updated: number;
  acceptedRows: Array<{
    line: number;
    ruleId: string;
    description: string;
    action: AcceptedRule['action'];
  }>;
  rejectedRows: RejectedRule[];
}

/** Toutes les conditions sont écrites : une cellule vidée efface l'ancienne valeur. */
function conditions(rule: ErrorRule) {
  return {
    description: rule.description,
    source: rule.source,
    resourceType: rule.resourceType ?? null,
    urlMatch: rule.urlMatch ?? null,
    textMatch: rule.textMatch ?? null,
    statusMatch: rule.statusMatch ?? null,
    firstPartyOnly: rule.firstPartyOnly ?? null,
    minCount: rule.minCount ?? null,
    domCheck: rule.domCheck ?? null,
    verdict: rule.verdict,
    incidentType: rule.incidentType ?? null,
  };
}

@Injectable()
export class RuleImportService {
  constructor(private readonly prisma: PrismaService) {}

  importFile(
    { organizationId }: AuthenticatedUser,
    file: Buffer | undefined,
    dto: RuleImportDto,
  ): Promise<RuleImportReport> {
    return explainImportErrors(async () => {
      const table = await readTableFile(requireFile(file), dto.sheet);
      const existing = await this.existingIds(this.prisma, organizationId);
      const evaluated = evaluateRuleTable(table, existing, dto.updateExisting ?? false);
      if (dto.dryRun || evaluated.accepted.length === 0) {
        return this.report(table, evaluated, dto.dryRun ?? false);
      }
      const created = await this.prisma.$transaction(
        (tx: Prisma.TransactionClient) => this.save(tx, organizationId, evaluated.accepted),
        { timeout: 30_000, maxWait: 10_000 },
      );
      return { ...this.report(table, evaluated, false), created };
    });
  }

  /** Renvoie le nombre de règles réellement créées. */
  private async save(
    tx: Prisma.TransactionClient,
    organizationId: string,
    accepted: AcceptedRule[],
  ): Promise<number> {
    const now = Date.now();
    const { count } = await tx.errorRule.createMany({
      data: accepted
        .filter(({ action }) => action === 'CREATE')
        .map(({ rule, isActive }, index) => ({
          organizationId,
          ruleId: rule.id,
          ...conditions(rule),
          isActive: isActive ?? true,
          // La première règle qui correspond l'emporte : l'ordre du fichier est gardé.
          createdAt: new Date(now + index),
        })),
      // Double clic ou création simultanée : la règle déjà enregistrée est gardée.
      skipDuplicates: true,
    });
    for (const { rule, isActive } of accepted.filter(({ action }) => action === 'UPDATE')) {
      await tx.errorRule.updateMany({
        where: { organizationId, ruleId: rule.id },
        data: { ...conditions(rule), isActive },
      });
    }
    return count;
  }

  private async existingIds(
    db: Pick<Prisma.TransactionClient, 'errorRule'>,
    organizationId: string,
  ): Promise<Set<string>> {
    const rules = await db.errorRule.findMany({
      where: { organizationId },
      select: { ruleId: true },
    });
    return new Set(rules.map((rule) => rule.ruleId));
  }

  private report(
    table: TableFile,
    { total, accepted, rejected }: ReturnType<typeof evaluateRuleTable>,
    dryRun: boolean,
  ): RuleImportReport {
    const created = accepted.filter(({ action }) => action === 'CREATE').length;
    return {
      dryRun,
      sheets: table.sheets,
      sheet: table.sheet,
      total,
      created,
      updated: accepted.length - created,
      acceptedRows: accepted.map(({ line, rule, action }) => ({
        line,
        ruleId: rule.id,
        description: rule.description,
        action,
      })),
      rejectedRows: rejected,
    };
  }
}
