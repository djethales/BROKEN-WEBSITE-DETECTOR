import { detectDelimiter, parseCsvRecords } from '../common/csv';
import { normalizeRequestedUrl, type RequestedUrl } from './check-sites.utils';

export interface CsvInput {
  filePath: string;
  column: string;
}

export function parseCsvArguments(args: string[]): CsvInput {
  if (args.length === 0) {
    throw new Error('Indique le fichier et sa colonne URL avec --file et --column.');
  }

  let filePath: string | undefined;
  let column: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const option = args[index];
    const value = args[index + 1]?.trim();
    if (!value || value.startsWith('--')) {
      throw new Error(`L’option ${option} doit être suivie d’une valeur.`);
    }
    if (option === '--file') {
      if (filePath) {
        throw new Error('L’option --file ne peut être indiquée qu’une fois.');
      }
      filePath = value;
    } else if (option === '--column') {
      if (column) {
        throw new Error('L’option --column ne peut être indiquée qu’une fois.');
      }
      column = value;
    } else {
      throw new Error(`Argument inconnu : ${option}.`);
    }
    index += 1;
  }
  if (!filePath || !column) {
    throw new Error('Indique le fichier et sa colonne URL avec --file et --column.');
  }
  return { filePath, column };
}

export function parseCsvUrlColumn(text: string, columnName: string): RequestedUrl[] {
  const content = text.replace(/^\uFEFF/, '');
  const records = parseCsvRecords(content, detectDelimiter(content)).map(
    ({ fields }) => fields,
  );
  const header = records[0];
  if (!header) {
    throw new Error('Le fichier CSV est vide.');
  }

  const matchingColumns = header
    .map((value, index) => ({ value: value.trim().toLowerCase(), index }))
    .filter((item) => item.value === columnName.trim().toLowerCase());
  if (matchingColumns.length === 0) {
    throw new Error(`Colonne "${columnName}" introuvable dans le CSV.`);
  }
  if (matchingColumns.length > 1) {
    throw new Error(`La colonne "${columnName}" apparaît plusieurs fois dans le CSV.`);
  }

  const columnIndex = matchingColumns[0].index;
  const urls = new Map<string, RequestedUrl>();
  for (let index = 1; index < records.length; index += 1) {
    const value = records[index][columnIndex]?.trim();
    if (!value) {
      continue;
    }
    let url: RequestedUrl;
    try {
      url = normalizeRequestedUrl(value);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Enregistrement CSV ${index + 1} : ${message}`);
    }
    if (!urls.has(url.normalized)) {
      urls.set(url.normalized, url);
    }
  }
  if (urls.size === 0) {
    throw new Error(`Aucune URL trouvée dans la colonne "${columnName}".`);
  }
  return [...urls.values()];
}
