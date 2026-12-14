import type { Prisma } from '@prisma/client';

interface StoredCyclePage {
  siteUrlId: string;
  url: string;
  label: string | null;
  pageState: string;
  checkId: string;
  checkedAt: string;
  verdict: string;
  incidentType: string | null;
  reason: string | null;
  durationMs: number;
}

export interface ExportSnapshot {
  siteId: string;
  siteName: string;
  siteState: string;
  completedAt: Date;
  pages: Prisma.JsonValue;
}

function parseStoredPages(value: Prisma.JsonValue): StoredCyclePage[] {
  if (!Array.isArray(value)) {
    throw new Error('Historique CSV invalide : les pages du cycle doivent être une liste.');
  }

  return value.map((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new Error('Historique CSV invalide : une page du cycle est mal formée.');
    }
    const {
      siteUrlId,
      url,
      label,
      pageState,
      checkId,
      checkedAt,
      verdict,
      incidentType,
      reason,
      durationMs,
    } = item;
    if (
      typeof siteUrlId !== 'string' ||
      typeof url !== 'string' ||
      (typeof label !== 'string' && label !== null) ||
      typeof pageState !== 'string' ||
      typeof checkId !== 'string' ||
      typeof checkedAt !== 'string' ||
      typeof verdict !== 'string' ||
      (typeof incidentType !== 'string' && incidentType !== null) ||
      (typeof reason !== 'string' && reason !== null) ||
      typeof durationMs !== 'number'
    ) {
      throw new Error('Historique CSV invalide : une page du cycle contient des champs invalides.');
    }
    return {
      siteUrlId,
      url,
      label,
      pageState,
      checkId,
      checkedAt,
      verdict,
      incidentType,
      reason,
      durationMs,
    };
  });
}

function csvCell(value: string | number): string {
  const text = String(value);
  const safeText = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safeText.replace(/"/g, '""')}"`;
}

export function serializeSiteHistoryCsv(snapshots: ExportSnapshot[]): string {
  const rows = [
    [
      'date_cycle',
      'id_site',
      'nom_site',
      'statut_site',
      'site_casse',
      'id_url',
      'url',
      'libelle',
      'statut_url',
      'id_controle',
      'date_controle',
      'verdict',
      'type_incident',
      'raison',
      'duree_ms',
    ],
  ];

  for (const snapshot of snapshots) {
    const pages = parseStoredPages(snapshot.pages).sort((a, b) => a.url.localeCompare(b.url));
    for (const page of pages) {
      rows.push([
        snapshot.completedAt.toISOString(),
        snapshot.siteId,
        snapshot.siteName,
        snapshot.siteState,
        snapshot.siteState === 'BROKEN' ? 'oui' : 'non',
        page.siteUrlId,
        page.url,
        page.label ?? '',
        page.pageState,
        page.checkId,
        page.checkedAt,
        page.verdict,
        page.incidentType ?? '',
        page.reason ?? '',
        String(page.durationMs),
      ]);
    }
  }

  return `\uFEFF${rows.map((row) => row.map(csvCell).join(';')).join('\r\n')}\r\n`;
}
