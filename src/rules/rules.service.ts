import { readFileSync } from 'fs';
import { isAbsolute, join } from 'path';
import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { ENV, type Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.module';
import { mergeRules, type EffectiveRule } from './organization-rules';
import { rulesFileSchema, type ErrorRule } from './rules.schema';

@Injectable()
export class RulesService implements OnModuleInit {
  private compiled: ErrorRule[] = [];

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit(): void {
    const path = isAbsolute(this.env.RULES_FILE)
      ? this.env.RULES_FILE
      : join(process.cwd(), this.env.RULES_FILE);
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    this.compiled = rulesFileSchema.parse(parsed);
  }

  getDefaultRules(): ErrorRule[] {
    return this.compiled;
  }

  /** Règles par défaut complétées par celles de l'organisation, lues à chaque contrôle. */
  async getRulesFor(organizationId: string): Promise<EffectiveRule[]> {
    const stored = await this.prisma.errorRule.findMany({
      where: { organizationId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        ruleId: true,
        description: true,
        source: true,
        resourceType: true,
        urlMatch: true,
        textMatch: true,
        statusMatch: true,
        firstPartyOnly: true,
        minCount: true,
        domCheck: true,
        verdict: true,
        incidentType: true,
        isActive: true,
      },
    });
    return mergeRules(this.compiled, stored);
  }
}
