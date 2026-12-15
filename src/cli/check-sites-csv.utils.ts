import { normalizeRequestedUrl, type RequestedUrl } from './check-sites.utils';

export interface CsvInput {
  filePath: string;
  column: string;
}

function detectDelimiter(text: string): ',' | ';' {
  let inQuotes = false;
  let commas = 0;
  let semicolons = 0;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"') {
      if (inQuotes && text[index + 1] === '"') {
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && (character === '\r' || character === '\n')) {
      break;
    } else if (!inQuotes && character === ',') {
      commas += 1;
    } else if (!inQuotes && character === ';') {
      semicolons += 1;
    }
  }
  return semicolons > commas ? ';' : ',';
}

function parseRecords(text: string, delimiter: ',' | ';'): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let inQuotes = false;
  let quoteClosed = false;

  const finishField = () => {
    record.push(field);
    field = '';
    quoteClosed = false;
  };
  const finishRecord = () => {
    finishField();
    if (record.some((value) => value.trim().length > 0)) {
      records.push(record);
    }
    record = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
          quoteClosed = true;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (quoteClosed) {
      if (character === delimiter) {
        finishField();
      } else if (character === '\r' || character === '\n') {
        if (character === '\r' && text[index + 1] === '\n') {
          index += 1;
        }
        finishRecord();
      } else if (character !== ' ' && character !== '\t') {
        throw new Error('CSV invalide : caractère inattendu après un champ entre guillemets.');
      }
      continue;
    }

    if (character === '"') {
      if (field.length > 0) {
        throw new Error('CSV invalide : guillemet inattendu dans un champ.');
      }
      inQuotes = true;
    } else if (character === delimiter) {
      finishField();
    } else if (character === '\r' || character === '\n') {
      if (character === '\r' && text[index + 1] === '\n') {
        index += 1;
      }
      finishRecord();
    } else {
      field += character;
    }
  }

  if (inQuotes) {
    throw new Error('CSV invalide : guillemet non fermé.');
  }
  if (field.length > 0 || record.length > 0 || quoteClosed) {
    finishRecord();
  }
  return records;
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
  const records = parseRecords(content, detectDelimiter(content));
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
