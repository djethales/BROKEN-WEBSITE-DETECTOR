import { BadRequestException, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ImportError, MAX_IMPORT_BYTES } from './import-error';

export interface UploadedTable {
  buffer: Buffer;
}

export const UploadTable = () =>
  UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_BYTES, files: 1 } }));

export function requireFile(file: Buffer | undefined): Buffer {
  if (!file?.length) {
    throw new ImportError('Choisissez un fichier CSV, XLS ou XLSX non vide.');
  }
  return file;
}

/** Une erreur d'import devient une réponse 400 avec son message en français. */
export async function explainImportErrors<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    throw error instanceof ImportError ? new BadRequestException(error.message) : error;
  }
}
