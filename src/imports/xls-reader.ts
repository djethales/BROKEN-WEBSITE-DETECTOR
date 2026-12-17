import * as CFB from 'cfb';
import { ImportError } from './import-error';

/**
 * Lecteur minimal des classeurs Excel 97-2003 (.xls, format BIFF8) : noms des
 * feuilles et valeurs des cellules. Les formats d'affichage sont ignorés : une
 * date est lue comme un nombre.
 */
export interface SheetRows {
  name: string;
  /** Cellules par ligne ; l'index 0 est la première ligne de la feuille. */
  rows: string[][];
}

const RECORD = {
  EOF: 0x000a,
  FILEPASS: 0x002f,
  CONTINUE: 0x003c,
  BOUNDSHEET: 0x0085,
  MULRK: 0x00bd,
  SST: 0x00fc,
  LABELSST: 0x00fd,
  FORMULA: 0x0006,
  NUMBER: 0x0203,
  LABEL: 0x0204,
  BOOLERR: 0x0205,
  STRING: 0x0207,
  RK: 0x027e,
  BOF: 0x0809,
} as const;
const BIFF8 = 0x0600;

interface BiffRecord {
  type: number;
  /** Données de l'enregistrement, puis de ses suites (CONTINUE). */
  parts: Buffer[];
  next: number;
}

function readRecord(stream: Buffer, offset: number): BiffRecord | null {
  if (offset + 4 > stream.length) {
    return null;
  }
  const type = stream.readUInt16LE(offset);
  const parts: Buffer[] = [];
  let cursor = offset;
  do {
    const size = stream.readUInt16LE(cursor + 2);
    parts.push(stream.subarray(cursor + 4, cursor + 4 + size));
    cursor += 4 + size;
  } while (cursor + 4 <= stream.length && stream.readUInt16LE(cursor) === RECORD.CONTINUE);
  return { type, parts, next: cursor };
}

/** Lit des chaînes Unicode qui peuvent être coupées entre plusieurs CONTINUE. */
class StringReader {
  private part = 0;

  constructor(
    private readonly parts: Buffer[],
    private position: number,
  ) {}

  private advance(): void {
    while (this.position >= this.parts[this.part].length) {
      this.part += 1;
      this.position = 0;
      if (this.part >= this.parts.length) {
        throw new RangeError('Chaîne tronquée');
      }
    }
  }

  private take(size: 1 | 2 | 4): number {
    this.advance();
    const value = this.parts[this.part].readUIntLE(this.position, size);
    this.position += size;
    return value;
  }

  private skip(size: number): void {
    let remaining = size;
    while (remaining > 0) {
      this.advance();
      const step = Math.min(remaining, this.parts[this.part].length - this.position);
      this.position += step;
      remaining -= step;
    }
  }

  read(): string {
    const length = this.take(2);
    let flags = this.take(1);
    const runs = flags & 0x08 ? this.take(2) : 0;
    const extension = flags & 0x04 ? this.take(4) : 0;
    let text = '';
    while (text.length < length) {
      if (this.position >= this.parts[this.part].length) {
        // Chaque suite répète l'octet qui indique l'encodage des caractères.
        this.advance();
        flags = this.take(1);
      }
      const part = this.parts[this.part];
      const width = flags & 0x01 ? 2 : 1;
      const count = Math.min(length - text.length, Math.floor((part.length - this.position) / width));
      if (count === 0) {
        throw new RangeError('Chaîne tronquée');
      }
      const end = this.position + count * width;
      text += part.toString(width === 2 ? 'utf16le' : 'latin1', this.position, end);
      this.position = end;
    }
    this.skip(runs * 4 + extension);
    return text;
  }
}

function decodeRk(value: number): number {
  let result: number;
  if (value & 0x02) {
    result = value >> 2;
  } else {
    const bytes = Buffer.alloc(8);
    bytes.writeInt32LE(value & ~0x03, 4);
    result = bytes.readDoubleLE(0);
  }
  return value & 0x01 ? result / 100 : result;
}

function readSheet(stream: Buffer, start: number, strings: string[]): string[][] {
  const rows: string[][] = [];
  const set = (row: number, column: number, value: string | number | boolean) => {
    (rows[row] ??= [])[column] = String(value);
  };
  let depth = 0;
  let pendingString: { row: number; column: number } | null = null;
  for (let record = readRecord(stream, start); record; record = readRecord(stream, record.next)) {
    const data = record.parts[0];
    if (record.type === RECORD.BOF) {
      depth += 1;
      continue;
    }
    if (record.type === RECORD.EOF) {
      depth -= 1;
      if (depth <= 0) {
        break;
      }
      continue;
    }
    // Les graphiques sont imbriqués dans la feuille : leurs valeurs sont ignorées.
    if (depth !== 1) {
      continue;
    }
    switch (record.type) {
      case RECORD.LABELSST:
        set(data.readUInt16LE(0), data.readUInt16LE(2), strings[data.readUInt32LE(6)] ?? '');
        break;
      case RECORD.LABEL:
        set(data.readUInt16LE(0), data.readUInt16LE(2), new StringReader(record.parts, 6).read());
        break;
      case RECORD.NUMBER:
        set(data.readUInt16LE(0), data.readUInt16LE(2), data.readDoubleLE(6));
        break;
      case RECORD.RK:
        set(data.readUInt16LE(0), data.readUInt16LE(2), decodeRk(data.readInt32LE(6)));
        break;
      case RECORD.MULRK: {
        const row = data.readUInt16LE(0);
        const first = data.readUInt16LE(2);
        for (let index = 0; 4 + index * 6 + 6 <= data.length - 2; index += 1) {
          set(row, first + index, decodeRk(data.readInt32LE(4 + index * 6 + 2)));
        }
        break;
      }
      case RECORD.BOOLERR:
        if (data[7] === 0) {
          set(data.readUInt16LE(0), data.readUInt16LE(2), data[6] === 1);
        }
        break;
      case RECORD.FORMULA: {
        const row = data.readUInt16LE(0);
        const column = data.readUInt16LE(2);
        if (data.readUInt16LE(12) !== 0xffff) {
          set(row, column, data.readDoubleLE(6));
        } else if (data[6] === 0) {
          pendingString = { row, column };
        } else if (data[6] === 1) {
          set(row, column, data[8] === 1);
        }
        break;
      }
      case RECORD.STRING:
        if (pendingString) {
          set(pendingString.row, pendingString.column, new StringReader(record.parts, 0).read());
          pendingString = null;
        }
        break;
      default:
        break;
    }
  }
  return Array.from(rows, (row) => Array.from(row ?? [], (cell) => cell ?? ''));
}

function readWorkbook(file: Buffer): SheetRows[] {
  const container = CFB.read(file, { type: 'buffer' });
  const entry = CFB.find(container, '/Workbook') ?? CFB.find(container, '/Book');
  if (!entry) {
    throw new ImportError('Le fichier ne contient pas de classeur Excel lisible.');
  }
  const stream = Buffer.from(entry.content as Uint8Array);
  const sheets: Array<{ name: string; offset: number }> = [];
  const strings: string[] = [];
  for (let record = readRecord(stream, 0); record; record = readRecord(stream, record.next)) {
    const data = record.parts[0];
    if (record.type === RECORD.EOF) {
      break;
    }
    if (record.type === RECORD.BOF && data.readUInt16LE(0) !== BIFF8) {
      throw new ImportError(
        'Ce fichier vient d’une version d’Excel trop ancienne. Enregistrez-le au format .xlsx.',
      );
    }
    if (record.type === RECORD.FILEPASS) {
      throw new ImportError('Le fichier Excel est protégé par un mot de passe.');
    }
    if (record.type === RECORD.BOUNDSHEET && data[5] === 0) {
      const end = 8 + data[6] * (data[7] & 0x01 ? 2 : 1);
      sheets.push({
        offset: data.readUInt32LE(0),
        name: data.toString(data[7] & 0x01 ? 'utf16le' : 'latin1', 8, end),
      });
    }
    if (record.type === RECORD.SST) {
      const count = data.readUInt32LE(4);
      const reader = new StringReader(record.parts, 8);
      for (let index = 0; index < count; index += 1) {
        strings.push(reader.read());
      }
    }
  }
  return sheets.map(({ name, offset }) => ({ name, rows: readSheet(stream, offset, strings) }));
}

export function readXls(file: Buffer): SheetRows[] {
  try {
    return readWorkbook(file);
  } catch (error) {
    throw error instanceof ImportError
      ? error
      : new ImportError('Le fichier Excel est illisible ou endommagé.');
  }
}
