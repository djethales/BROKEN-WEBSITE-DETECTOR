import { INCIDENT_TYPES } from '../common/types';
import { errorRuleSchema, type ErrorRule } from '../rules/rules.schema';
import { isPatternTooSlow } from '../rules/safe-pattern';
import { ImportError } from './import-error';
import type { TableFile } from './table-file';

export const MAX_RULE_ROWS = 500;
/** Les expressions sont essayées dans le processus de l'API : durée totale limitée. */
const PATTERN_BUDGET_MS = 2000;

type Field = Exclude<keyof ErrorRule, 'id'> | 'ruleId' | 'isActive';

interface ColumnDefinition {
  field: Field;
  title: string;
  aliases?: string[];
  max?: number;
  required?: boolean;
}

/** Colonnes du modèle, dans l'ordre. Le nom technique du champ est aussi accepté. */
const COLUMNS: ColumnDefinition[] = [
  { field: 'ruleId', title: 'Identifiant', aliases: ['id'], max: 80, required: true },
  { field: 'description', title: 'Description', max: 300, required: true },
  { field: 'source', title: 'Erreurs concernées', required: true },
  { field: 'verdict', title: 'Résultat', required: true },
  { field: 'incidentType', title: 'Type d’incident' },
  { field: 'textMatch', title: 'Texte de l’erreur', max: 256 },
  { field: 'urlMatch', title: 'Adresse du fichier', max: 256 },
  { field: 'statusMatch', title: 'Statut de la requête', max: 256 },
  { field: 'resourceType', title: 'Type de ressource', max: 120 },
  { field: 'minCount', title: 'Nombre minimal d’erreurs' },
  { field: 'firstPartyOnly', title: 'Seulement les fichiers du site' },
  { field: 'domCheck', title: 'Vérification' },
  { field: 'isActive', title: 'Active' },
];

const TEMPLATE_ROWS: Array<Partial<Record<Field, string>>> = [
  {
    ruleId: 'EXEMPLE_IGNORER_CHAT',
    description: 'Exemple : bruit du module de discussion.',
    source: 'Console du navigateur',
    verdict: 'Ignorer l’erreur',
    textMatch: 'chat|messenger',
    isActive: 'non',
  },
  {
    ruleId: 'EXEMPLE_API_EN_PANNE',
    description: 'Exemple : l’API du site répond en erreur.',
    source: 'Requête réseau',
    verdict: 'Site en panne',
    incidentType: 'Erreur HTTP',
    urlMatch: '/api/',
    statusMatch: '^5',
    minCount: '2',
    firstPartyOnly: 'oui',
    isActive: 'non',
  },
];

/** « Résultat », « resultat » et « RÉSULTAT » sont équivalents. */
function normalize(value: string): string {
  return value
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^a-z0-9*]/g, '');
}

function choices(values: readonly string[], labels: Record<string, string[]>): Map<string, string> {
  return new Map(
    values.flatMap((value) =>
      [value, ...(labels[value] ?? [])].map((label): [string, string] => [normalize(label), value]),
    ),
  );
}

const SOURCES = choices(['*', 'console', 'pageerror', 'network', 'dom'], {
  '*': ['Toutes les erreurs', 'Toutes'],
  console: ['Console du navigateur'],
  pageerror: ['Erreur JavaScript', 'JavaScript'],
  network: ['Requête réseau', 'Réseau'],
  dom: ['Contenu de la page', 'Page'],
});
const VERDICTS = choices(['IGNORE', 'DOUBTFUL', 'BROKEN'], {
  IGNORE: ['Ignorer l’erreur', 'Ignorer'],
  DOUBTFUL: ['Site à surveiller', 'À surveiller'],
  BROKEN: ['Site en panne', 'En panne', 'Panne'],
});
const INCIDENTS = choices(INCIDENT_TYPES, {
  HTTP_ERROR: ['Erreur HTTP'],
  UNREACHABLE: ['Injoignable'],
  CSS_FAILED: ['CSS en échec'],
  JS_FAILED: ['JavaScript en échec'],
  JS_ERROR: ['Erreur JavaScript'],
  BLANK_PAGE: ['Page blanche'],
  OTHER: ['Autre'],
});
const DOM_CHECKS = choices(['visibleTextTooShort', 'stylesheetsDeclaredButEmpty'], {
  visibleTextTooShort: ['Presque aucun texte visible'],
  stylesheetsDeclaredButEmpty: ['Feuilles de style vides'],
});
const BOOLEANS = choices(['true', 'false'], {
  true: ['oui', 'vrai', 'yes', 'x', '1'],
  false: ['non', 'faux', 'no', '0'],
});

export interface AcceptedRule {
  line: number;
  rule: ErrorRule;
  /** `undefined` : colonne vide ; active à la création, inchangée à la mise à jour. */
  isActive: boolean | undefined;
  action: 'CREATE' | 'UPDATE';
}

export interface RejectedRule {
  line: number;
  value: string;
  code: 'INVALID' | 'DUPLICATE' | 'EXISTING';
  reason: string;
}

/** Associe chaque titre à un champ. Un titre inconnu est refusé : une condition mal
 * nommée serait perdue et la règle s'appliquerait à trop d'erreurs. */
function readHeader(fields: string[]): Map<Field, number> {
  const known = new Map(
    COLUMNS.flatMap(({ field, title, aliases = [] }) =>
      [field, title, ...aliases].map((name): [string, Field] => [normalize(name), field]),
    ),
  );
  const columns = new Map<Field, number>();
  fields.forEach((title, index) => {
    if (!title.trim()) {
      return;
    }
    const field = known.get(normalize(title));
    if (!field) {
      throw new ImportError(
        `Colonne inconnue : « ${title.trim().slice(0, 80)} ». Utilisez les titres du modèle.`,
      );
    }
    if (columns.has(field)) {
      throw new ImportError(`La colonne « ${title.trim().slice(0, 80)} » est présente deux fois.`);
    }
    columns.set(field, index);
  });
  const missing = COLUMNS.filter(({ field, required }) => required && !columns.has(field));
  if (missing.length > 0) {
    throw new ImportError(
      `Colonnes obligatoires absentes : ${missing.map(({ title }) => title).join(', ')}.`,
    );
  }
  return columns;
}

type RowResult = { rule: ErrorRule; isActive: boolean | undefined } | { problem: string };

function readRow(read: (field: Field) => string): RowResult {
  for (const { field, title, max, required } of COLUMNS) {
    const value = read(field);
    if (required && !value) {
      return { problem: `« ${title} » est obligatoire.` };
    }
    if (max && value.length > max) {
      return { problem: `« ${title} » dépasse ${max} caractères.` };
    }
  }
  const source = SOURCES.get(normalize(read('source')));
  if (!source) {
    return { problem: `Erreurs concernées inconnues : « ${read('source').slice(0, 80)} ».` };
  }
  const verdict = VERDICTS.get(normalize(read('verdict')));
  if (!verdict) {
    return { problem: `Résultat inconnu : « ${read('verdict').slice(0, 80)} ».` };
  }
  const optional: Array<[Field, Map<string, string>]> = [
    ['incidentType', INCIDENTS],
    ['domCheck', DOM_CHECKS],
    ['firstPartyOnly', BOOLEANS],
    ['isActive', BOOLEANS],
  ];
  const chosen: Partial<Record<Field, string>> = {};
  for (const [field, values] of optional) {
    const value = read(field);
    chosen[field] = value ? values.get(normalize(value)) : undefined;
    if (value && !chosen[field]) {
      const title = COLUMNS.find((column) => column.field === field)?.title;
      return { problem: `Valeur inconnue pour « ${title} » : « ${value.slice(0, 80)} ».` };
    }
  }
  if (verdict === 'BROKEN' && !chosen.incidentType) {
    return { problem: 'Un site en panne demande un type d’incident.' };
  }
  if ((source === 'dom') !== Boolean(chosen.domCheck)) {
    return {
      problem:
        source === 'dom'
          ? 'Le contenu de la page demande une vérification.'
          : 'Une vérification demande « Contenu de la page » comme erreurs concernées.',
    };
  }
  const minCount = read('minCount');
  if (minCount && !(/^\d{1,5}$/.test(minCount) && Number(minCount) >= 1 && Number(minCount) <= 10000)) {
    return { problem: 'Le nombre minimal d’erreurs doit être un entier de 1 à 10000.' };
  }
  const parsed = errorRuleSchema.safeParse({
    id: read('ruleId'),
    description: read('description'),
    source,
    verdict,
    // Sans effet pour un autre résultat qu'une panne.
    incidentType: verdict === 'BROKEN' ? chosen.incidentType : undefined,
    textMatch: read('textMatch') || undefined,
    urlMatch: read('urlMatch') || undefined,
    statusMatch: read('statusMatch') || undefined,
    resourceType: read('resourceType').toLowerCase() || undefined,
    minCount: minCount ? Number(minCount) : undefined,
    firstPartyOnly: chosen.firstPartyOnly === 'true' || undefined,
    domCheck: chosen.domCheck,
  });
  if (!parsed.success) {
    // Les autres contraintes du schéma sont déjà vérifiées ci-dessus.
    return { problem: 'Une expression régulière est invalide.' };
  }
  return {
    rule: parsed.data,
    isActive: chosen.isActive === undefined ? undefined : chosen.isActive === 'true',
  };
}

export function evaluateRuleTable(
  table: TableFile,
  existingIds: ReadonlySet<string>,
  updateExisting: boolean,
): { total: number; accepted: AcceptedRule[]; rejected: RejectedRule[] } {
  const [header, ...rows] = table.rows;
  if (!header) {
    throw new ImportError(
      table.sheet ? `La feuille « ${table.sheet} » est vide.` : 'Le fichier est vide.',
    );
  }
  const columns = readHeader(header.fields);
  if (rows.length === 0) {
    throw new ImportError('Le fichier ne contient aucune règle sous la ligne des titres.');
  }
  if (rows.length > MAX_RULE_ROWS) {
    throw new ImportError(
      `Le fichier dépasse ${MAX_RULE_ROWS} règles. Découpez-le en plusieurs fichiers.`,
    );
  }
  const seen = new Map<string, number>();
  const accepted: AcceptedRule[] = [];
  const rejected: RejectedRule[] = [];
  const started = Date.now();
  for (const { line, fields } of rows) {
    const read = (field: Field) => {
      const index = columns.get(field);
      return index === undefined ? '' : (fields[index] ?? '').trim();
    };
    const ruleId = read('ruleId');
    const reject = (code: RejectedRule['code'], reason: string) =>
      rejected.push({ line, value: ruleId.slice(0, 200), code, reason });

    const result = readRow(read);
    if ('problem' in result) {
      reject('INVALID', result.problem);
      continue;
    }
    const firstLine = seen.get(ruleId);
    if (firstLine !== undefined) {
      reject('DUPLICATE', `Identifiant déjà présent à la ligne ${firstLine}.`);
      continue;
    }
    const exists = existingIds.has(ruleId);
    if (exists && !updateExisting) {
      reject('EXISTING', 'Une règle avec cet identifiant existe déjà.');
      continue;
    }
    const { textMatch, urlMatch, statusMatch } = result.rule;
    if ([textMatch, urlMatch, statusMatch].some((pattern) => pattern && isPatternTooSlow(pattern))) {
      reject('INVALID', 'Une expression est trop lente. Simplifiez les répétitions imbriquées.');
    } else {
      seen.set(ruleId, line);
      accepted.push({ line, ...result, action: exists ? 'UPDATE' : 'CREATE' });
    }
    if (Date.now() - started > PATTERN_BUDGET_MS) {
      throw new ImportError(
        'Les expressions de ce fichier sont trop longues à vérifier. Simplifiez-les ou découpez le fichier.',
      );
    }
  }
  return { total: rows.length, accepted, rejected };
}

/** Modèle à remplir : point-virgule et BOM, pour s'ouvrir directement dans Excel en français. */
export function ruleTemplateCsv(): string {
  const cell = (value: string) => (/[";\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  const lines = [
    COLUMNS.map(({ title }) => title),
    ...TEMPLATE_ROWS.map((row) => COLUMNS.map(({ field }) => row[field] ?? '')),
  ];
  return `\uFEFF${lines.map((line) => line.map(cell).join(';')).join('\r\n')}\r\n`;
}
