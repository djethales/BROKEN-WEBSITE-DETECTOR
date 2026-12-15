import type { SiteState } from './api';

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
