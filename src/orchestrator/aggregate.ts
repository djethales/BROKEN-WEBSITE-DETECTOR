import type { SiteState } from '../common/types';
import type { TransitionResult } from './transition';

export interface PageStateRef {
  currentState: SiteState;
  stateReason: string | null;
}

const SEVERITY: Record<SiteState, number> = {
  HEALTHY: 0,
  UNKNOWN: 1,
  MAINTENANCE: 1,
  DOUBTFUL: 2,
  BLOCKED: 3,
  BROKEN: 4,
};

/**
 * État d'un site = pire état de ses pages actives déjà contrôlées. Une page
 * UNKNOWN (pas encore contrôlée) ne dégrade pas un site connu ; le site n'est
 * UNKNOWN que si aucune page n'a d'état connu. MAINTENANCE est porté par le
 * site lui-même et n'est jamais calculé ici.
 */
export function aggregateSiteState(pages: PageStateRef[]): {
  state: SiteState;
  reason: string | null;
} {
  if (pages.length === 0) {
    return { state: 'UNKNOWN', reason: 'Aucune page active.' };
  }
  const known = pages.filter(
    (page) => page.currentState !== 'UNKNOWN' && page.currentState !== 'MAINTENANCE',
  );
  if (known.length === 0) {
    return { state: 'UNKNOWN', reason: pages[0]!.stateReason };
  }
  let worst = known[0]!;
  for (const page of known) {
    if (SEVERITY[page.currentState] > SEVERITY[worst.currentState]) {
      worst = page;
    }
  }
  return { state: worst.currentState, reason: worst.stateReason };
}

export interface IncidentPlan {
  /** Action sur l'entrée IncidentPage de la page contrôlée. */
  page: 'none' | 'open' | 'touch' | 'resolve';
  /** Action sur l'incident unique du site. */
  incident: 'none' | 'create' | 'resolve';
}

/**
 * Traduit la transition d'une page en actions sur l'incident unique du site.
 * `otherOpenPages` compte les pages encore touchées, hors page contrôlée.
 */
export function planIncident(input: {
  result: TransitionResult;
  siteHasOpenIncident: boolean;
  pageHasOpenEntry: boolean;
  otherOpenPages: number;
}): IncidentPlan {
  const { result, siteHasOpenIncident, pageHasOpenEntry, otherOpenPages } = input;
  if (result.openIncident) {
    return { page: 'open', incident: siteHasOpenIncident ? 'none' : 'create' };
  }
  if (result.updateOpenIncident) {
    return { page: 'touch', incident: 'none' };
  }
  if (result.resolveIncident) {
    return { page: 'resolve', incident: otherOpenPages === 0 ? 'resolve' : 'none' };
  }
  // Incident sans page encore touchée (ex. page désactivée) : une page saine
  // suffit à le clore.
  if (
    siteHasOpenIncident &&
    !pageHasOpenEntry &&
    otherOpenPages === 0 &&
    result.currentState === 'HEALTHY'
  ) {
    return { page: 'none', incident: 'resolve' };
  }
  return { page: 'none', incident: 'none' };
}
