import { siteUrlProblem } from '../sites/site-url.validation';
import type { ImportCandidate } from './candidates';
import { ImportError, MAX_IMPORT_ROWS } from './import-error';

/** Désigne la valeur elle-même : la réponse entière, ou un élément de type texte. */
export const SELF_PATH = '$';

export interface PayloadProperty {
  path: string;
  sample: string;
  /** Adresses valides parmi les premiers éléments. */
  validUrls: number;
}

export interface PayloadRoot {
  path: string;
  count: number;
  properties: PayloadProperty[];
}

const MAX_ROOT_DEPTH = 5;
const MAX_PROPERTY_DEPTH = 4;
const MAX_ROOTS = 50;
const MAX_PROPERTIES = 100;
const SAMPLE_ITEMS = 20;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isScalar(value: unknown): value is string | number {
  return typeof value === 'string' || typeof value === 'number';
}

export function readJsonPath(source: unknown, path: string): unknown {
  if (path === SELF_PATH) {
    return source;
  }
  return path
    .replace(/^\$\./, '')
    .split('.')
    .reduce<unknown>(
      (current, key) =>
        typeof current === 'object' && current !== null && Object.hasOwn(current, key)
          ? (current as Record<string, unknown>)[key]
          : undefined,
      source,
    );
}

/** Enfants accessibles par un chemin : une clé contenant un point serait ambiguë. */
function children(value: Record<string, unknown>, path: string): Array<[string, unknown]> {
  return Object.entries(value)
    .filter(([key]) => key && !key.includes('.'))
    .map(([key, child]) => [path === SELF_PATH ? key : `${path}.${key}`, child]);
}

function describeItems(items: unknown[]): PayloadProperty[] {
  const properties = new Map<string, PayloadProperty>();
  const visit = (value: unknown, path: string, depth: number) => {
    if (isScalar(value)) {
      const text = String(value).trim();
      const valid = siteUrlProblem(text) === null ? 1 : 0;
      const known = properties.get(path);
      if (known) {
        known.validUrls += valid;
        known.sample ||= text.slice(0, 120);
      } else if (properties.size < MAX_PROPERTIES) {
        properties.set(path, { path, sample: text.slice(0, 120), validUrls: valid });
      }
    } else if (isObject(value) && depth < MAX_PROPERTY_DEPTH) {
      children(value, path).forEach(([childPath, child]) => visit(child, childPath, depth + 1));
    }
  };
  items.slice(0, SAMPLE_ITEMS).forEach((item) => visit(item, SELF_PATH, 0));
  return [...properties.values()].sort((left, right) => right.validUrls - left.validUrls);
}

/** Cherche les listes de la réponse et les propriétés de leurs éléments. */
export function describePayload(payload: unknown): PayloadRoot[] {
  const roots: PayloadRoot[] = [];
  const visit = (value: unknown, path: string, depth: number) => {
    if (Array.isArray(value)) {
      if (value.length > 0 && roots.length < MAX_ROOTS) {
        roots.push({ path, count: value.length, properties: describeItems(value) });
      }
    } else if (isObject(value) && depth < MAX_ROOT_DEPTH) {
      children(value, path).forEach(([childPath, child]) => visit(child, childPath, depth + 1));
    }
  };
  visit(payload, SELF_PATH, 0);
  if (roots.length === 0) {
    throw new ImportError('La réponse de l’API ne contient aucune liste d’éléments.');
  }
  const score = (root: PayloadRoot) => root.properties[0]?.validUrls ?? 0;
  return roots.sort((left, right) => score(right) - score(left));
}

export function payloadCandidates(
  payload: unknown,
  mapping: {
    rootPath: string;
    urlProperty: string;
    nameProperty?: string;
    clientNameProperty?: string;
  },
): ImportCandidate[] {
  const items = readJsonPath(payload, mapping.rootPath);
  if (!Array.isArray(items)) {
    throw new ImportError(`Le chemin « ${mapping.rootPath} » ne contient pas une liste.`);
  }
  if (items.length === 0) {
    throw new ImportError(`La liste « ${mapping.rootPath} » est vide.`);
  }
  if (items.length > MAX_IMPORT_ROWS) {
    throw new ImportError(`La liste dépasse ${MAX_IMPORT_ROWS} éléments.`);
  }
  const read = (item: unknown, path: string | undefined) => {
    const value = path ? readJsonPath(item, path) : undefined;
    return isScalar(value) ? String(value) : '';
  };
  const candidates = items.map((item, index) => ({
    line: index + 1,
    url: read(item, mapping.urlProperty),
    name: read(item, mapping.nameProperty),
    clientName: read(item, mapping.clientNameProperty),
  }));
  if (candidates.every((candidate) => !candidate.url)) {
    throw new ImportError(`La propriété « ${mapping.urlProperty} » est absente des éléments.`);
  }
  return candidates;
}
