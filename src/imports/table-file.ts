import readXlsxFile from 'read-excel-file/node';
import { detectDelimiter, parseCsvRecords, type CsvDelimiter } from '../common/csv';
import { siteUrlProblem } from '../sites/site-url.validation';
import type { ImportCandidate } from './candidates';
import { ImportError, MAX_IMPORT_ROWS } from './import-error';
import { readXls, type SheetRows } from './xls-reader';
import { assertSafeXlsx } from './xlsx-guard';

export type TableFormat = 'CSV' | 'XLS' | 'XLSX';

interface TableRow {
  line: number;
  fields: string[];
}

export interface TableFile {
  format: TableFormat;
  delimiter: CsvDelimiter | null;
  sheets: string[];
  sheet: string | null;
  rows: TableRow[];
}

export interface TableColumn {
  index: number;
  name: string;
  samples: string[];
  /** Nombre d'adresses valides dans la colonne. */
  validUrls: number;
}

export interface TablePreview {
  format: TableFormat;
  delimiter: CsvDelimiter | null;
  sheets: string[];
  sheet: string | null;
  hasHeader: boolean;
  rowCount: number;
  columns: TableColumn[];
  suggested: { url: number | null; name: number | null; clientName: number | null };
}

const MAX_COLUMNS = 100;
const NAME_HEADER = /^(nom|name|site|nom du site|site name|titre|title|libell[ée])$/i;
const CLIENT_HEADER = /^(client|nom du client|client name|customer|soci[ée]t[ée]|entreprise|company)$/i;

/** Le type vient du contenu : l'extension et le type MIME peuvent être faux. */
export function detectFormat(file: Buffer): TableFormat {
  if (file.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    return 'XLSX';
  }
  if (file.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) {
    return 'XLS';
  }
  return 'CSV';
}

function decodeText(file: Buffer): string {
  let text: string;
  if (file[0] === 0xff && file[1] === 0xfe) {
    text = new TextDecoder('utf-16le').decode(file);
  } else if (file[0] === 0xfe && file[1] === 0xff) {
    text = new TextDecoder('utf-16be').decode(file);
  } else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(file);
    } catch {
      // Encodage habituel des CSV enregistrés par Excel sous Windows.
      text = new TextDecoder('windows-1252').decode(file);
    }
  }
  if (text.includes('\u0000') || /^\s*</.test(text)) {
    throw new ImportError('Format non reconnu. Utilisez un fichier CSV, XLS ou XLSX.');
  }
  return text;
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value);
}

async function readXlsx(file: Buffer): Promise<SheetRows[]> {
  assertSafeXlsx(file);
  try {
    const sheets = await readXlsxFile(file);
    return sheets.map(({ sheet, data }) => ({
      name: sheet,
      rows: data.map((row) => row.map(cellText)),
    }));
  } catch {
    throw new ImportError('Le fichier Excel est illisible ou endommagé.');
  }
}

export async function readTableFile(file: Buffer, requestedSheet?: string): Promise<TableFile> {
  const format = detectFormat(file);
  if (format === 'CSV') {
    const text = decodeText(file);
    const delimiter = detectDelimiter(text);
    try {
      return { format, delimiter, sheets: [], sheet: null, rows: parseCsvRecords(text, delimiter) };
    } catch (error) {
      throw new ImportError(error instanceof Error ? error.message : 'CSV invalide.');
    }
  }
  const workbook = format === 'XLS' ? readXls(file) : await readXlsx(file);
  const hasContent = ({ rows }: SheetRows) => rows.some((row) => row.some((cell) => cell.trim()));
  // Sans choix de l'utilisateur : la première feuille non vide.
  const selected = requestedSheet
    ? workbook.find(({ name }) => name === requestedSheet)
    : (workbook.find(hasContent) ?? workbook[0]);
  if (!selected) {
    throw new ImportError(
      requestedSheet
        ? `La feuille « ${requestedSheet} » est introuvable dans le fichier.`
        : 'Le fichier Excel ne contient aucune feuille.',
    );
  }
  return {
    format,
    delimiter: null,
    sheets: workbook.map(({ name }) => name),
    sheet: selected.name,
    rows: selected.rows
      .map((fields, index) => ({ line: index + 1, fields }))
      .filter(({ fields }) => fields.some((field) => field.trim())),
  };
}

/** Lignes de données, sans l'en-tête, après vérification des limites. */
function splitRows(
  table: TableFile,
  requestedHeader?: boolean,
): { header: string[] | null; rows: TableRow[] } {
  const [first] = table.rows;
  if (!first) {
    throw new ImportError(
      table.sheet ? `La feuille « ${table.sheet} » est vide.` : 'Le fichier est vide.',
    );
  }
  // Sans choix de l'utilisateur : une première ligne avec une URL n'est pas un en-tête.
  const hasHeader =
    requestedHeader ?? !first.fields.some((field) => siteUrlProblem(field.trim()) === null);
  const rows = hasHeader ? table.rows.slice(1) : table.rows;
  if (rows.length === 0) {
    throw new ImportError('Le fichier ne contient aucune ligne de données.');
  }
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new ImportError(
      `Le fichier dépasse ${MAX_IMPORT_ROWS} lignes. Découpez-le en plusieurs fichiers.`,
    );
  }
  return { header: hasHeader ? first.fields : null, rows };
}

function columnLetters(index: number): string {
  const letter = String.fromCharCode(65 + (index % 26));
  return index < 26 ? letter : columnLetters(Math.floor(index / 26) - 1) + letter;
}

export function previewTable(table: TableFile, requestedHeader?: boolean): TablePreview {
  const { header, rows } = splitRows(table, requestedHeader);
  const width = table.rows.reduce((max, row) => Math.max(max, row.fields.length), 0);
  const columns: TableColumn[] = [];
  for (let index = 0; index < width && columns.length < MAX_COLUMNS; index += 1) {
    const title = (header?.[index] ?? '').trim();
    const values = rows.map((row) => (row.fields[index] ?? '').trim()).filter(Boolean);
    if (!title && values.length === 0) {
      continue;
    }
    columns.push({
      index,
      name: (title || `Colonne ${columnLetters(index)}`).slice(0, 120),
      samples: values.slice(0, 3).map((value) => value.slice(0, 120)),
      validUrls: values.filter((value) => siteUrlProblem(value) === null).length,
    });
  }
  const url = columns.reduce<TableColumn | null>(
    (best, column) => (column.validUrls > (best?.validUrls ?? 0) ? column : best),
    null,
  );
  const byHeader = (pattern: RegExp) =>
    header
      ? (columns.find((column) => column !== url && pattern.test(column.name))?.index ?? null)
      : null;
  return {
    format: table.format,
    delimiter: table.delimiter,
    sheets: table.sheets,
    sheet: table.sheet,
    hasHeader: header !== null,
    rowCount: rows.length,
    columns,
    suggested: {
      url: url?.index ?? null,
      name: byHeader(NAME_HEADER),
      clientName: byHeader(CLIENT_HEADER),
    },
  };
}

export function tableCandidates(
  table: TableFile,
  mapping: { hasHeader?: boolean; urlColumn: number; nameColumn?: number; clientNameColumn?: number },
): ImportCandidate[] {
  const { rows } = splitRows(table, mapping.hasHeader);
  for (const column of [mapping.urlColumn, mapping.nameColumn, mapping.clientNameColumn]) {
    if (column !== undefined && !table.rows.some((row) => column < row.fields.length)) {
      throw new ImportError('La colonne choisie n’existe pas dans le fichier.');
    }
  }
  const read = (row: TableRow, column: number | undefined) =>
    column === undefined ? '' : (row.fields[column] ?? '');
  return rows.map((row) => ({
    line: row.line,
    url: read(row, mapping.urlColumn),
    name: read(row, mapping.nameColumn),
    clientName: read(row, mapping.clientNameColumn),
  }));
}
