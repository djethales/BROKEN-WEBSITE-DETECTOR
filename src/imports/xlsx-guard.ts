import { inflateRawSync } from 'node:zlib';
import { ImportError } from './import-error';

const MAX_UNZIPPED_BYTES = 50 * 1024 * 1024;
const MAX_ENTRIES = 2000;
const MAX_CELLS = 2_000_000;

function columnNumber(letters: string): number {
  return [...letters].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0);
}

/** Une seule cellule très éloignée suffit à faire réserver des milliards de cases. */
function assertSafeSheet(xml: string): void {
  let columns = 0;
  let rows = 0;
  for (const match of xml.matchAll(/\br\s*=\s*["']([A-Z]{1,3})(\d{1,7})["']/g)) {
    columns = Math.max(columns, columnNumber(match[1]));
    rows = Math.max(rows, Number(match[2]));
  }
  if (columns * rows > MAX_CELLS) {
    throw new ImportError(
      'Une feuille du fichier Excel est trop étendue. Supprimez les lignes et colonnes inutiles.',
    );
  }
}

/**
 * Un .xlsx est une archive ZIP : un petit fichier peut se décompresser en
 * plusieurs gigaoctets. On le décompresse avec un plafond avant de le confier au
 * lecteur Excel, sans croire les tailles annoncées par l'archive.
 */
export function assertSafeXlsx(file: Buffer): void {
  const invalid = () => new ImportError('Le fichier Excel est illisible ou endommagé.');
  const tooLarge = () =>
    new ImportError('Le fichier Excel est trop volumineux une fois décompressé.');
  const end = file.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > file.length) {
    throw invalid();
  }
  const entries = file.readUInt16LE(end + 10);
  if (entries > MAX_ENTRIES) {
    throw tooLarge();
  }
  let offset = file.readUInt32LE(end + 16);
  let remaining = MAX_UNZIPPED_BYTES;
  for (let index = 0; index < entries; index += 1) {
    if (offset + 46 > file.length || file.readUInt32LE(offset) !== 0x02014b50) {
      throw invalid();
    }
    const method = file.readUInt16LE(offset + 10);
    const compressedSize = file.readUInt32LE(offset + 20);
    const nameLength = file.readUInt16LE(offset + 28);
    const local = file.readUInt32LE(offset + 42);
    const name = file.toString('utf8', offset + 46, offset + 46 + nameLength);
    if (local + 30 > file.length) {
      throw invalid();
    }
    const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
    if (start + compressedSize > file.length || (method !== 0 && method !== 8)) {
      throw invalid();
    }
    let content = file.subarray(start, start + compressedSize);
    if (method === 8) {
      try {
        content = inflateRawSync(content, { maxOutputLength: remaining });
      } catch (error) {
        throw (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE'
          ? tooLarge()
          : invalid();
      }
    }
    remaining -= content.length;
    if (remaining <= 0) {
      throw tooLarge();
    }
    if (/worksheets\/[^/]+\.xml$/i.test(name)) {
      assertSafeSheet(content.toString('utf8'));
    }
    offset +=
      46 + nameLength + file.readUInt16LE(offset + 30) + file.readUInt16LE(offset + 32);
  }
}
