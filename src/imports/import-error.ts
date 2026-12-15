/** Erreur d'import dont le message, en français, peut être montré à l'utilisateur. */
export class ImportError extends Error {}

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;
