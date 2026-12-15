export type CsvDelimiter = ',' | ';' | '\t' | '|';

export interface CsvRecord {
  /** Ligne du fichier où commence l'enregistrement (à partir de 1). */
  line: number;
  fields: string[];
}

const DELIMITERS: CsvDelimiter[] = [',', ';', '\t', '|'];

/** Séparateur le plus fréquent de la première ligne non vide, hors guillemets. */
export function detectDelimiter(text: string): CsvDelimiter {
  const counts = new Map<string, number>(DELIMITERS.map((delimiter) => [delimiter, 0]));
  let inQuotes = false;
  let hasContent = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"') {
      hasContent = true;
      if (inQuotes && text[index + 1] === '"') {
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && (character === '\r' || character === '\n')) {
      if (hasContent) {
        break;
      }
    } else if (!inQuotes) {
      hasContent = true;
      const count = counts.get(character);
      if (count !== undefined) {
        counts.set(character, count + 1);
      }
    }
  }
  return DELIMITERS.reduce((best, delimiter) =>
    (counts.get(delimiter) ?? 0) > (counts.get(best) ?? 0) ? delimiter : best,
  );
}

/** Lit un CSV (guillemets, retours à la ligne dans un champ). Ignore les lignes vides. */
export function parseCsvRecords(text: string, delimiter: CsvDelimiter): CsvRecord[] {
  const records: CsvRecord[] = [];
  let record: string[] = [];
  let field = '';
  let inQuotes = false;
  let quoteClosed = false;
  let line = 1;
  let recordLine = 1;

  const finishField = () => {
    record.push(field);
    field = '';
    quoteClosed = false;
  };
  const finishRecord = () => {
    finishField();
    if (record.some((value) => value.trim().length > 0)) {
      records.push({ line: recordLine, fields: record });
    }
    record = [];
    line += 1;
    recordLine = line;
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
        if (character === '\n') {
          line += 1;
        }
        field += character;
      }
      continue;
    }

    if (character === delimiter) {
      finishField();
    } else if (character === '\r' || character === '\n') {
      if (character === '\r' && text[index + 1] === '\n') {
        index += 1;
      }
      finishRecord();
    } else if (quoteClosed) {
      if (character !== ' ' && character !== '\t') {
        throw new Error('CSV invalide : caractère inattendu après un champ entre guillemets.');
      }
    } else if (character === '"') {
      if (field.length > 0) {
        throw new Error('CSV invalide : guillemet inattendu dans un champ.');
      }
      inQuotes = true;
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
