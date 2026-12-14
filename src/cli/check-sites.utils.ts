import { urlKey } from '../sites/site-urls';

export interface RequestedUrl {
  original: string;
  normalized: string;
  hostname: string;
}

export interface CandidateSite {
  id: string;
  name: string;
  monitoringEnabled: boolean;
  urls: Array<{ url: string; monitoringEnabled: boolean }>;
}

export function normalizeRequestedUrl(value: string): RequestedUrl {
  const rawUrl = value.trim();
  if (!rawUrl) {
    throw new Error('Une URL est vide.');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`URL invalide : ${rawUrl}`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(`Seules les URLs HTTP et HTTPS sont acceptées : ${rawUrl}`);
  }
  return {
    original: rawUrl,
    normalized: urlKey(parsed.href),
    hostname: parsed.hostname,
  };
}

export function parseUrlArguments(args: string[]): RequestedUrl[] {
  if (args.length === 0) {
    throw new Error('Fournis au moins une URL avec --url. Utilise --help pour voir un exemple.');
  }

  const requested = new Map<string, RequestedUrl>();
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] !== '--url') {
      throw new Error(`Argument inconnu : ${args[index]}. Utilise --help pour voir un exemple.`);
    }
    const rawUrl = args[index + 1];
    if (!rawUrl || rawUrl.startsWith('--')) {
      throw new Error('Chaque option --url doit être suivie d’une URL.');
    }
    index += 1;
    const requestedUrl = normalizeRequestedUrl(rawUrl);
    if (!requested.has(requestedUrl.normalized)) {
      requested.set(requestedUrl.normalized, requestedUrl);
    }
  }
  return [...requested.values()];
}

export function resolveSiteIds(urls: RequestedUrl[], sites: CandidateSite[]): string[] {
  const siteIds = new Set<string>();
  for (const requested of urls) {
    const matches = sites.flatMap((site) =>
      site.urls
        .filter((page) => urlKey(page.url) === requested.normalized)
        .map((page) => ({ site, page })),
    );
    if (matches.length === 0) {
      throw new Error(
        `URL non enregistrée : ${requested.original}. Seules les URLs déjà rattachées à un site sont acceptées.`,
      );
    }
    if (matches.length > 1) {
      throw new Error(`URL associée à plusieurs sites : ${requested.original}.`);
    }

    const [{ site, page }] = matches;
    if (!site.monitoringEnabled || !page.monitoringEnabled) {
      throw new Error(`URL désactivée ou site inactif : ${requested.original}.`);
    }
    siteIds.add(site.id);
  }
  return [...siteIds];
}
