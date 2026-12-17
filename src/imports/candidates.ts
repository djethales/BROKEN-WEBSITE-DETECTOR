import { siteUrlProblem } from '../sites/site-url.validation';
import { urlKey } from '../sites/site-urls';

export interface ImportCandidate {
  /** Ligne du fichier, ou rang de l'élément dans la liste de l'API. */
  line: number;
  url: string;
  name: string;
  clientName: string;
}

export interface AcceptedSite {
  line: number;
  url: string;
  name: string;
  clientName: string | null;
}

export type RejectionCode = 'INVALID' | 'DUPLICATE' | 'EXISTING';

export interface RejectedRow {
  line: number;
  value: string;
  code: RejectionCode;
  reason: string;
}

const MAX_NAME_LENGTH = 120;

/** Trie les lignes : à créer, adresse invalide, doublon dans la source, déjà suivie. */
export function evaluateCandidates(
  candidates: ImportCandidate[],
  existingUrls: string[],
): { accepted: AcceptedSite[]; rejected: RejectedRow[] } {
  const existing = new Set(existingUrls.map(urlKey));
  const seen = new Map<string, number>();
  const accepted: AcceptedSite[] = [];
  const rejected: RejectedRow[] = [];

  for (const candidate of candidates) {
    const { line } = candidate;
    const url = candidate.url.trim();
    const reject = (code: RejectionCode, reason: string) =>
      rejected.push({ line, value: url.slice(0, 200), code, reason });

    const problem = siteUrlProblem(url);
    if (problem) {
      reject('INVALID', problem);
      continue;
    }
    const key = urlKey(url);
    const firstLine = seen.get(key);
    if (firstLine !== undefined) {
      reject('DUPLICATE', `Déjà présente à la ligne ${firstLine}`);
      continue;
    }
    seen.set(key, line);
    if (existing.has(key)) {
      reject('EXISTING', 'Déjà suivie par votre organisation');
      continue;
    }
    accepted.push({
      line,
      url,
      name: (candidate.name.trim() || new URL(url).hostname).slice(0, MAX_NAME_LENGTH),
      clientName: candidate.clientName.trim().slice(0, MAX_NAME_LENGTH) || null,
    });
  }
  return { accepted, rejected };
}
