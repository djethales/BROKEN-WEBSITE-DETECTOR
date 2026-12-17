import { isURL } from 'class-validator';

export const SITE_URL_MAX_LENGTH = 2048;
export const SITE_URL_OPTIONS = { protocols: ['http', 'https'], require_protocol: true };
export const SITE_URL_MESSAGE =
  'L’adresse doit être une URL valide commençant par http:// ou https://.';

/** Raison du refus en français, ou null si l'adresse est valide. Mêmes règles que les DTO. */
export function siteUrlProblem(value: string): string | null {
  if (!value) {
    return 'Adresse vide';
  }
  if (value.length > SITE_URL_MAX_LENGTH) {
    return `Adresse trop longue (${SITE_URL_MAX_LENGTH} caractères maximum)`;
  }
  if (!/^https?:\/\//i.test(value)) {
    return 'L’adresse doit commencer par http:// ou https://';
  }
  return isURL(value, SITE_URL_OPTIONS) && URL.canParse(value) ? null : 'Format d’URL invalide';
}
