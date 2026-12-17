import { errorRuleSchema, type ErrorRule } from './rules.schema';

/** Règle prête à être évaluée ; `untrusted` : expressions saisies par une organisation. */
export type EffectiveRule = ErrorRule & { untrusted?: boolean };

export interface StoredRule {
  ruleId: string;
  description: string;
  source: string;
  resourceType: string | null;
  urlMatch: string | null;
  textMatch: string | null;
  statusMatch: string | null;
  firstPartyOnly: boolean | null;
  minCount: number | null;
  domCheck: string | null;
  verdict: string;
  incidentType: string | null;
  isActive: boolean;
}

function toRule({ ruleId, isActive: _isActive, ...stored }: StoredRule): EffectiveRule | null {
  const defined = Object.entries(stored).filter(([, value]) => value !== null && value !== '');
  const parsed = errorRuleSchema.safeParse({ id: ruleId, ...Object.fromEntries(defined) });
  return parsed.success ? { ...parsed.data, untrusted: true } : null;
}

/**
 * Règles appliquées à une organisation. Ses propres règles passent d'abord, car
 * la première règle qui correspond l'emporte. Une règle qui reprend l'identifiant
 * d'une règle par défaut la remplace à sa place, ou la désactive si elle est
 * inactive. Une règle invalide est ignorée : la règle par défaut reste appliquée.
 */
export function mergeRules(defaults: ErrorRule[], stored: StoredRule[]): EffectiveRule[] {
  const defaultIds = new Set(defaults.map((rule) => rule.id));
  const storedById = new Map(stored.map((rule) => [rule.ruleId, rule]));
  const own = stored
    .filter((rule) => rule.isActive && !defaultIds.has(rule.ruleId))
    .map(toRule)
    .filter((rule): rule is EffectiveRule => rule !== null);
  const base = defaults.flatMap((rule): EffectiveRule[] => {
    const override = storedById.get(rule.id);
    if (!override) {
      return [rule];
    }
    return override.isActive ? [toRule(override) ?? rule] : [];
  });
  return [...own, ...base];
}
