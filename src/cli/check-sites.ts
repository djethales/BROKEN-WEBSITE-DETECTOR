import '../load-dotenv';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseUrlArguments, resolveSiteIds, type CandidateSite } from './check-sites.utils';
import { parseCsvArguments, parseCsvUrlColumn } from './check-sites-csv.utils';

interface SiteListItem {
  id: string;
  name: string;
  monitoringEnabled: boolean;
}

interface SiteUrlItem {
  url: string;
  monitoringEnabled: boolean;
}

interface ManualRun {
  id: string;
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  totalPages: number;
  completedPages: number;
  failedPages: number;
  error: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function apiErrorMessage(payload: unknown): string {
  if (isRecord(payload) && 'message' in payload) {
    const message = payload.message;
    if (typeof message === 'string') {
      return message;
    }
    if (Array.isArray(message) && message.every((item) => typeof item === 'string')) {
      return message.join('; ');
    }
  }
  return 'réponse invalide du serveur';
}

async function requestApi(
  apiBaseUrl: string,
  path: string,
  options: RequestInit = {},
  cookie?: string,
): Promise<{ response: Response; payload: unknown }> {
  const headers = new Headers(options.headers);
  if (cookie) {
    headers.set('Cookie', cookie);
  }
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...options,
    headers,
    signal: AbortSignal.timeout(15000),
  });
  const body = await response.text();
  let payload: unknown = null;
  if (body) {
    try {
      payload = JSON.parse(body);
    } catch {
      throw new Error(`Réponse JSON invalide de l’API (HTTP ${response.status}).`);
    }
  }
  if (!response.ok) {
    throw new Error(`API HTTP ${response.status} : ${apiErrorMessage(payload)}`);
  }
  return { response, payload };
}

function parseSiteList(payload: unknown): {
  sites: SiteListItem[];
  totalPages: number;
} {
  if (
    !isRecord(payload) ||
    !Array.isArray(payload.data) ||
    !isRecord(payload.pagination) ||
    typeof payload.pagination.totalPages !== 'number'
  ) {
    throw new Error('Format inattendu reçu pour la liste des sites.');
  }
  const sites = payload.data.map((item): SiteListItem => {
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      typeof item.name !== 'string' ||
      typeof item.monitoringEnabled !== 'boolean'
    ) {
      throw new Error('Format inattendu reçu pour un site.');
    }
    return { id: item.id, name: item.name, monitoringEnabled: item.monitoringEnabled };
  });
  return { sites, totalPages: payload.pagination.totalPages };
}

function parseSiteUrls(payload: unknown): SiteUrlItem[] {
  if (!Array.isArray(payload)) {
    throw new Error('Format inattendu reçu pour les URLs du site.');
  }
  return payload.map((item): SiteUrlItem => {
    if (
      !isRecord(item) ||
      typeof item.url !== 'string' ||
      typeof item.monitoringEnabled !== 'boolean'
    ) {
      throw new Error('Format inattendu reçu pour une URL de site.');
    }
    return { url: item.url, monitoringEnabled: item.monitoringEnabled };
  });
}

function parseManualRun(payload: unknown): ManualRun {
  const value = isRecord(payload) && 'run' in payload ? payload.run : payload;
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !isManualRunStatus(value.status) ||
    typeof value.totalPages !== 'number' ||
    typeof value.completedPages !== 'number' ||
    typeof value.failedPages !== 'number' ||
    (typeof value.error !== 'string' && value.error !== null)
  ) {
    throw new Error('Format inattendu reçu pour l’exécution manuelle.');
  }
  return {
    id: value.id,
    status: value.status,
    totalPages: value.totalPages,
    completedPages: value.completedPages,
    failedPages: value.failedPages,
    error: value.error,
  };
}

function isManualRunStatus(value: unknown): value is ManualRun['status'] {
  return value === 'QUEUED' || value === 'RUNNING' || value === 'COMPLETED' || value === 'FAILED';
}

async function promptEmail(): Promise<string> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await terminal.question('Courriel administrateur : ')).trim();
  } finally {
    terminal.close();
  }
}

async function promptPassword(): Promise<string> {
  const input = process.stdin;
  if (!input.isTTY) {
    throw new Error('Saisis CHECK_ADMIN_PASSWORD dans l’environnement pour un terminal non interactif.');
  }

  process.stdout.write('Mot de passe : ');
  input.setEncoding('utf8');
  input.setRawMode(true);
  input.resume();

  return new Promise((resolve, reject) => {
    let password = '';
    let finished = false;
    const finish = () => {
      if (finished) {
        return;
      }
      finished = true;
      input.setRawMode(false);
      input.pause();
      input.removeListener('data', onData);
      process.stdout.write('\n');
    };
    const onData = (chunk: string | Buffer) => {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      for (const character of text) {
        if (character === '\u0003') {
          finish();
          reject(new Error('Saisie du mot de passe annulée.'));
          return;
        }
        if (character === '\r' || character === '\n') {
          finish();
          resolve(password);
          return;
        }
        if (character === '\u007f' || character === '\b') {
          password = Array.from(password).slice(0, -1).join('');
          process.stdout.write('\b \b');
          continue;
        }
        password += character;
        process.stdout.write('*');
      }
    };
    input.on('data', onData);
  });
}

async function getCredentials(): Promise<{ email: string; password: string }> {
  const configuredEmail = process.env.CHECK_ADMIN_EMAIL?.trim();
  const configuredPassword = process.env.CHECK_ADMIN_PASSWORD;
  if ((!configuredEmail || !configuredPassword) && !process.stdin.isTTY) {
    throw new Error(
      'Dans un terminal non interactif, définis CHECK_ADMIN_EMAIL et CHECK_ADMIN_PASSWORD.',
    );
  }
  const email = configuredEmail || (await promptEmail());
  const password = configuredPassword || (await promptPassword());
  if (!email || !password) {
    throw new Error('Le courriel et le mot de passe sont obligatoires.');
  }
  return { email, password };
}

async function login(apiBaseUrl: string): Promise<string> {
  const credentials = await getCredentials();
  const { response } = await requestApi(apiBaseUrl, '/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(credentials),
  });
  const cookie = response.headers.get('set-cookie')?.split(';', 1)[0]?.trim();
  if (!cookie?.startsWith('monitor_session=')) {
    throw new Error('L’API n’a pas retourné le cookie de session attendu.');
  }
  return cookie;
}

async function findMatchingSites(
  apiBaseUrl: string,
  cookie: string,
  hostnames: string[],
): Promise<CandidateSite[]> {
  const sitesById = new Map<string, SiteListItem>();
  for (const hostname of hostnames) {
    let page = 1;
    let totalPages = 1;
    do {
      const query = new URLSearchParams({
        q: hostname.slice(-120),
        page: String(page),
        pageSize: '100',
      });
      const { payload } = await requestApi(
        apiBaseUrl,
        `/sites?${query.toString()}`,
        {},
        cookie,
      );
      const result = parseSiteList(payload);
      for (const site of result.sites) {
        sitesById.set(site.id, site);
      }
      totalPages = result.totalPages;
      page += 1;
    } while (page <= totalPages);
  }

  const candidates: CandidateSite[] = [];
  for (const site of sitesById.values()) {
    const { payload } = await requestApi(
      apiBaseUrl,
      `/sites/${encodeURIComponent(site.id)}/urls`,
      {},
      cookie,
    );
    candidates.push({
      ...site,
      urls: parseSiteUrls(payload),
    });
  }
  return candidates;
}

function parseApiBaseUrl(): string {
  const raw = process.env.CHECK_API_BASE_URL ?? 'http://localhost:3000/api/v1';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('CHECK_API_BASE_URL doit être une URL valide.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('CHECK_API_BASE_URL doit utiliser HTTP(S) sans identifiants intégrés.');
  }
  return url.toString().replace(/\/+$/, '');
}

function showHelp(): void {
  console.log(
    [
      'Usage : npm run check:sites -- --url <URL> [--url <URL> ...]',
      '       npm run check:sites:csv -- --file <chemin> --column <nom>',
      '',
      'Les URLs doivent déjà être enregistrées et actives dans l’application.',
      'Chaque site correspondant est vérifié avec toutes ses URLs actives.',
      'Le mode CSV détecte le séparateur virgule ou point-virgule et ignore les cellules vides.',
      'La commande demande les identifiants administrateur si CHECK_ADMIN_EMAIL',
      'et CHECK_ADMIN_PASSWORD ne sont pas définis.',
      '',
      'Exemple :',
      'npm run check:sites -- --url https://exemple.fr --url https://autre.fr',
      'npm run check:sites:csv -- --file ./sites.csv --column sites',
    ].join('\n'),
  );
}

async function getRequestedUrls(args: string[]) {
  if (args.includes('--file') || args.includes('--column')) {
    const csv = parseCsvArguments(args);
    const text = await readFile(resolve(csv.filePath), 'utf8');
    return parseCsvUrlColumn(text, csv.column);
  }
  return parseUrlArguments(args);
}

async function run(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    showHelp();
    return;
  }
  const requestedUrls = await getRequestedUrls(args);
  const apiBaseUrl = parseApiBaseUrl();
  const cookie = await login(apiBaseUrl);
  let operationFailed = false;

  try {
    const hostnames = [...new Set(requestedUrls.map((url) => url.hostname))];
    const sites = await findMatchingSites(apiBaseUrl, cookie, hostnames);
    const siteIds = resolveSiteIds(requestedUrls, sites);
    const runs: ManualRun[] = [];
    for (let offset = 0; offset < siteIds.length; offset += 100) {
      const batchSiteIds = siteIds.slice(offset, offset + 100);
      const { payload } = await requestApi(
        apiBaseUrl,
        '/runs/batch',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': `cli-${randomUUID()}`,
          },
          body: JSON.stringify({ siteIds: batchSiteIds }),
        },
        cookie,
      );
      const runInfo = parseManualRun(payload);
      runs.push(runInfo);
      console.log(
        `Exécution ${runInfo.id} : ${runInfo.status} (${batchSiteIds.length} site(s), ${runInfo.totalPages} URL(s)).`,
      );
    }

    const failedRuns: string[] = [];
    for (const queuedRun of runs) {
      let runInfo = queuedRun;
      const deadline = Date.now() + 15 * 60 * 1000;
      while (runInfo.status === 'QUEUED' || runInfo.status === 'RUNNING') {
        if (Date.now() >= deadline) {
          throw new Error(`Délai dépassé; l’exécution ${runInfo.id} est toujours en cours.`);
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const result = await requestApi(
          apiBaseUrl,
          `/runs/${encodeURIComponent(runInfo.id)}`,
          {},
          cookie,
        );
        runInfo = parseManualRun(result.payload);
      }

      console.log(
        `Résultat : ${runInfo.status}; contrôles réussis ${runInfo.completedPages}/${runInfo.totalPages}; échecs ${runInfo.failedPages}.`,
      );
      if (runInfo.status === 'FAILED' || runInfo.failedPages > 0) {
        failedRuns.push(runInfo.error ?? `Échec de l’exécution ${runInfo.id}.`);
      }
    }
    if (failedRuns.length > 0) {
      throw new Error(failedRuns.join('\n'));
    }
  } catch (error) {
    operationFailed = true;
    throw error;
  } finally {
    try {
      await requestApi(apiBaseUrl, '/auth/logout', { method: 'POST' }, cookie);
    } catch (error) {
      if (!operationFailed) {
        throw error;
      }
      console.error(
        `La session API n’a pas pu être fermée : ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

void run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Échec de la vérification manuelle.');
  process.exitCode = 1;
});
