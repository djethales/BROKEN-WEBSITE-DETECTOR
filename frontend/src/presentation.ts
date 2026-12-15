import type {
  DomCheck,
  IncidentType,
  MembershipRole,
  RuleSource,
  RuleVerdict,
  SiteState,
} from './api';

const labels: Record<string, string> = {
  HEALTHY: 'Opérationnel',
  BROKEN: 'En panne',
  DOUBTFUL: 'À surveiller',
  BLOCKED: 'Bloqué',
  MAINTENANCE: 'Maintenance',
  UNKNOWN: 'Inconnu',
  QUEUED: 'En attente',
  RUNNING: 'En cours',
  COMPLETED: 'Terminé',
  FAILED: 'Échoué',
  OPEN: 'Ouvert',
  RESOLVED: 'Résolu',
  IGNORE: 'Ignorer',
  HTTP_ERROR: 'Erreur HTTP',
  UNREACHABLE: 'Injoignable',
  CSS_FAILED: 'CSS en échec',
  JS_FAILED: 'JavaScript en échec',
  JS_ERROR: 'Erreur JavaScript',
  BLANK_PAGE: 'Page blanche',
  OTHER: 'Autre',
};

export function statusLabel(status: string | null | undefined): string {
  return status ? labels[status] ?? status : 'Non déterminé';
}

export function statusTone(status: string | null | undefined): string {
  switch (status) {
    case 'HEALTHY':
    case 'RESOLVED':
    case 'COMPLETED':
      return 'success';
    case 'BROKEN':
    case 'BLOCKED':
    case 'FAILED':
      return 'danger';
    case 'DOUBTFUL':
    case 'QUEUED':
    case 'OPEN':
      return 'warning';
    case 'RUNNING':
      return 'info';
    default:
      return 'neutral';
  }
}

const roleLabels: Record<MembershipRole, string> = {
  OWNER: 'Propriétaire',
  ADMIN: 'Administrateur',
  OPERATOR: 'Opérateur',
  VIEWER: 'Lecteur',
};

export function roleLabel(role: MembershipRole): string {
  return roleLabels[role] ?? role;
}

export const canWrite = (role: MembershipRole) => role !== 'VIEWER';
export const canAdminister = (role: MembershipRole) => role === 'OWNER' || role === 'ADMIN';

export const incidentTypes: IncidentType[] = [
  'HTTP_ERROR',
  'UNREACHABLE',
  'CSS_FAILED',
  'JS_FAILED',
  'JS_ERROR',
  'BLANK_PAGE',
  'OTHER',
];

export function siteStateLabel(state: SiteState): string {
  return statusLabel(state);
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) {
    return 'Jamais';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return 'Date indisponible';
  }
  return new Intl.DateTimeFormat('fr-FR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export function formatShortDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'short',
  }).format(date);
}

export function formatDuration(durationMs: number): string {
  if (durationMs < 1000) {
    return `${Math.max(0, Math.round(durationMs))} ms`;
  }
  return `${(durationMs / 1000).toFixed(1)} s`;
}

export const ruleSourceLabels: Record<RuleSource, string> = {
  '*': 'Toutes les erreurs',
  console: 'Console du navigateur',
  pageerror: 'Erreur JavaScript',
  network: 'Requête réseau',
  dom: 'Contenu de la page',
};

export const domCheckLabels: Record<DomCheck, string> = {
  visibleTextTooShort: 'Presque aucun texte visible',
  stylesheetsDeclaredButEmpty: 'Feuilles de style vides',
};

export const ruleVerdictLabels: Record<RuleVerdict, string> = {
  IGNORE: 'Ignorer l’erreur',
  DOUBTFUL: 'Site à surveiller',
  BROKEN: 'Site en panne',
};
