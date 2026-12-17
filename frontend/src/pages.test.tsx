import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ManualRun, MembershipRole } from './api';
import { IncidentDetailPage } from './pages/IncidentsPage';
import { OrganizationPage } from './pages/OrganizationPage';
import { SettingsPage } from './pages/SettingsPage';
import { RulesPage } from './pages/RulesPage';
import { SiteDetailPage } from './pages/SiteDetailPage';
import { SitesPage } from './pages/SitesPage';

// Le premier rendu de MUI et la saisie simulée sont lents sur une machine chargée.
vi.setConfig({ testTimeout: 20_000 });

interface Call {
  method: string;
  path: string;
  body: unknown;
  headers: Record<string, string>;
}

type Answer = unknown | ((call: Call) => unknown);

const calls: Call[] = [];
let answers: Record<string, Answer> = {};

class Failure {
  readonly status: number;
  readonly message: string;
  constructor(status: number, message: string) {
    this.status = status;
    this.message = message;
  }
}

function formEntries(form: FormData): Array<[string, FormDataEntryValue]> {
  const entries: Array<[string, FormDataEntryValue]> = [];
  form.forEach((value, key) => entries.push([key, value]));
  return entries;
}

const pageOf = (data: unknown[]) => ({
  data,
  pagination: { page: 1, pageSize: 20, total: data.length, totalPages: 1 },
});

/** Les réponses sont choisies par « MÉTHODE /chemin », sans les paramètres d'URL. */
beforeEach(() => {
  calls.length = 0;
  answers = {};
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const call: Call = {
      method: init.method ?? 'GET',
      path: url.replace('/api/v1', ''),
      body:
        init.body instanceof FormData
          ? Object.fromEntries(formEntries(init.body))
          : init.body
            ? JSON.parse(String(init.body))
            : undefined,
      headers: init.headers as Record<string, string>,
    };
    calls.push(call);
    const key = `${call.method} ${call.path.split('?')[0]}`;
    if (!(key in answers)) {
      throw new Error(`Appel inattendu : ${key}`);
    }
    const answer = answers[key];
    const result = typeof answer === 'function' ? answer(call) : answer;
    return result instanceof Failure
      ? new Response(JSON.stringify({ message: result.message }), {
          status: result.status,
          headers: { 'Content-Type': 'application/json' },
        })
      : new Response(JSON.stringify(result), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(path: string, role: MembershipRole = 'OWNER') {
  const user = {
    userId: 'u1',
    email: 'moi@exemple.test',
    membershipId: 'm1',
    organizationId: 'o1',
    organizationName: 'Exemple',
    role,
    isPlatformOwner: role === 'OWNER',
  };
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<Outlet context={user} />}>
          <Route path="/sites" element={<SitesPage />} />
          <Route path="/sites/:siteId" element={<SiteDetailPage />} />
          <Route path="/incidents/:incidentId" element={<IncidentDetailPage />} />
          <Route path="/rules" element={<RulesPage />} />
          <Route path="/organization" element={<OrganizationPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/dashboard" element={<p>Accueil</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

const site = (id: string, monitoringEnabled = true) => ({
  id,
  name: `Site ${id}`,
  url: `https://${id}.test`,
  clientName: null,
  monitoringEnabled,
  criticality: 0,
  currentState: 'HEALTHY',
  stateReason: null,
  stateSince: '2026-12-01T10:00:00Z',
  lastCheckedAt: null,
  nextCheckAt: '2026-12-15T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  alertEmails: [],
  urls: [
    {
      id: `${id}-1`,
      url: `https://${id}.test`,
      label: null,
      isPrimary: true,
      origin: 'MANUAL',
      monitoringEnabled: true,
      currentState: 'HEALTHY',
      stateReason: null,
      lastCheckedAt: null,
    },
  ],
});

const run = (change: Partial<ManualRun> = {}) => ({
  id: 'r1',
  kind: 'BATCH',
  status: 'QUEUED',
  totalSites: 2,
  totalPages: 2,
  completedPages: 0,
  failedPages: 0,
  createdAt: '2026-12-15T10:00:00Z',
  finishedAt: null,
  error: null,
  ...change,
});

const posts = (path: string) => calls.filter((call) => call.method === 'POST' && call.path === path);

describe('contrôle groupé', () => {
  beforeEach(() => {
    answers['GET /sites'] = pageOf([site('a'), site('b'), site('c', false)]);
  });

  it('demande confirmation, envoie les sites choisis et affiche l’avancement', async () => {
    answers['POST /runs/batch'] = { run: run(), alreadyInProgress: false };
    const user = open('/sites');
    await user.click(await screen.findByLabelText('Sélectionner les sites actifs de cette page'));
    await user.click(screen.getByRole('button', { name: 'Contrôler' }));
    expect(posts('/runs/batch')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Lancer le contrôle' }));

    const tracker = await screen.findByRole('region', { name: 'Suivi du contrôle' });
    expect(within(tracker).getByText('En attente')).toBeTruthy();
    const [call] = posts('/runs/batch');
    expect(call.body).toEqual({ siteIds: ['a', 'b'] });
    expect(call.headers['Idempotency-Key']).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
  });

  it('prévient quand un contrôle était déjà en cours et garde la sélection', async () => {
    answers['POST /runs/batch'] = { run: run({ status: 'RUNNING' }), alreadyInProgress: true };
    const user = open('/sites');
    await user.click(await screen.findByLabelText('Sélectionner les sites actifs de cette page'));
    await user.click(screen.getByRole('button', { name: 'Contrôler' }));
    await user.click(screen.getByRole('button', { name: 'Lancer le contrôle' }));
    expect(await screen.findByText(/aucune nouvelle demande n’a été créée/)).toBeTruthy();
    expect(screen.getByText(/2 sites sélectionnés/)).toBeTruthy();
  });

  it('ne change de clé que si l’API a répondu', async () => {
    const results: Array<() => unknown> = [
      () => {
        throw new TypeError('coupure réseau');
      },
      () => new Failure(503, 'File d’attente indisponible.'),
      () => ({ run: run(), alreadyInProgress: false }),
    ];
    answers['POST /runs/batch'] = () => results.shift()!();
    const user = open('/sites');
    await user.click(await screen.findByLabelText('Sélectionner les sites actifs de cette page'));
    await user.click(screen.getByRole('button', { name: 'Contrôler' }));
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await user.click(await screen.findByRole('button', { name: 'Lancer le contrôle' }));
      await waitFor(() => expect(posts('/runs/batch')).toHaveLength(attempt));
    }
    const keys = posts('/runs/batch').map((call) => call.headers['Idempotency-Key']);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it('ne propose aucune sélection à un lecteur', async () => {
    open('/sites', 'VIEWER');
    await screen.findByText('Site a');
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });
});

describe('plusieurs pages par site', () => {
  beforeEach(() => {
    answers['GET /sites'] = pageOf([site('a')]);
    answers['GET /sites/a'] = {
      ...site('a'),
      urls: [
        ...site('a').urls,
        { ...site('a').urls[0], id: 'a-2', url: 'https://a.test/blog', label: 'Blog', isPrimary: false },
      ],
    };
  });

  it('crée un site avec ses pages, sans les lignes vides ou retirées', async () => {
    answers['POST /sites'] = site('n');
    const user = open('/sites');
    await user.click(await screen.findByRole('button', { name: 'Ajouter un site' }));
    await user.type(screen.getByLabelText(/Nom du site/), 'Nouveau');
    await user.type(screen.getByLabelText(/Adresse principale/), 'https://n.test');
    const add = screen.getByRole('button', { name: 'Ajouter une page' });
    for (let count = 0; count < 4; count += 1) {
      await user.click(add);
    }
    await user.type(screen.getByLabelText('Adresse de la page 1'), 'https://n.test/contact');
    await user.type(screen.getByLabelText('Nom de la page 1'), 'Contact');
    await user.type(screen.getByLabelText('Adresse de la page 2'), 'https://n.test/retiree');
    await user.type(screen.getByLabelText('Adresse de la page 3'), 'https://n.test/blog');
    await user.click(screen.getByRole('button', { name: 'Retirer la page 2' }));
    await user.click(screen.getByRole('button', { name: 'Créer le site' }));

    expect(await screen.findByText('Le site a été ajouté à la surveillance.')).toBeTruthy();
    expect(posts('/sites')[0].body).toEqual({
      name: 'Nouveau',
      url: 'https://n.test',
      criticality: 0,
      urls: [{ url: 'https://n.test/contact', label: 'Contact' }, { url: 'https://n.test/blog' }],
    });
  }, 30_000);

  it('montre les pages existantes et ne renvoie que les pages refusées', async () => {
    answers['PATCH /sites/a'] = site('a');
    answers['POST /sites/a/urls'] = (call: Call) =>
      (call.body as { url: string }).url.includes('autre')
        ? new Failure(400, 'Domaine différent.')
        : {};
    const user = open('/sites');
    await user.click(await screen.findByRole('button', { name: 'Modifier Site a' }));
    expect(await screen.findByText(/https:\/\/a\.test\/blog/)).toBeTruthy();
    const add = screen.getByRole('button', { name: 'Ajouter une page' });
    await user.click(add);
    await user.click(add);
    await user.type(screen.getByLabelText('Adresse de la page 1'), 'https://a.test/contact');
    await user.type(screen.getByLabelText('Adresse de la page 2'), 'https://autre.test/');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText(/autre\.test\/ non ajoutée : Domaine différent\./)).toBeTruthy();

    const left = screen.getByLabelText('Adresse de la page 1') as HTMLInputElement;
    expect(left.value).toBe('https://autre.test/');
    await user.clear(left);
    await user.type(left, 'https://a.test/tarifs');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Les modifications du site ont été enregistrées.')).toBeTruthy();
    expect(posts('/sites/a/urls').map((call) => (call.body as { url: string }).url)).toEqual([
      'https://a.test/contact',
      'https://autre.test/',
      'https://a.test/tarifs',
    ]);
  }, 30_000);
});

describe('fiche de site', () => {
  beforeEach(() => {
    answers['GET /sites/a'] = site('a');
    answers['GET /sites/a/checks'] = pageOf([]);
    answers['GET /incidents'] = pageOf([]);
  });

  it('suit le contrôle jusqu’à la fin puis recharge l’historique', async () => {
    answers['POST /runs/site'] = { run: run({ kind: 'SITE', totalSites: 1 }), alreadyInProgress: false };
    answers['GET /runs/r1'] = run({ status: 'COMPLETED', completedPages: 1, failedPages: 1 });
    const user = open('/sites/a');
    await user.click(await screen.findByRole('button', { name: 'Contrôler' }));
    await user.click(screen.getByRole('button', { name: 'Lancer le contrôle' }));
    const loads = () => calls.filter((call) => call.path.startsWith('/sites/a/checks')).length;
    const before = loads();
    expect(await screen.findByText('Terminé', {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByText(/1 page n’a pas pu être contrôlée/)).toBeTruthy();
    expect(posts('/runs/site')[0].body).toEqual({ siteId: 'a' });
    await waitFor(() => expect(loads()).toBe(before + 1));
  }, 10000);

  it('cache les actions au lecteur', async () => {
    open('/sites/a', 'VIEWER');
    await screen.findByRole('heading', { name: 'Site a' });
    for (const name of ['Contrôler', 'Modifier', 'Désactiver', 'Ajouter une page']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('affiche l’erreur de l’API et permet de réessayer', async () => {
    answers['GET /sites/a'] = new Failure(404, 'Site introuvable.');
    const user = open('/sites/a');
    expect(await screen.findByText('Site introuvable.')).toBeTruthy();
    answers['GET /sites/a'] = site('a');
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByRole('heading', { name: 'Site a' })).toBeTruthy();
  });
});

describe('incident', () => {
  const incident = {
    id: 'i1',
    type: 'HTTP_ERROR',
    openedAt: '2026-12-15T10:00:00Z',
    resolvedAt: null as string | null,
    site: { id: 'a', name: 'Site a', url: 'https://a.test' },
    pages: [],
    firstCheck: { id: 'c1', startedAt: '2026-12-15T10:00:00Z', reason: 'HTTP 500', verdict: 'BROKEN' },
    lastCheck: null,
  };

  it('est résolu après confirmation', async () => {
    answers['GET /incidents/i1'] = incident;
    answers['POST /incidents/i1/resolve'] = () => {
      answers['GET /incidents/i1'] = { ...incident, resolvedAt: '2026-12-15T11:00:00Z' };
      return answers['GET /incidents/i1'];
    };
    const user = open('/incidents/i1', 'OPERATOR');
    await user.click(await screen.findByRole('button', { name: 'Marquer comme résolu' }));
    expect(posts('/incidents/i1/resolve')).toHaveLength(0);
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Marquer comme résolu' }),
    );
    expect(await screen.findByText('Résolu')).toBeTruthy();
    expect(posts('/incidents/i1/resolve')).toHaveLength(1);
  });

  it('ne peut pas être résolu par un lecteur', async () => {
    answers['GET /incidents/i1'] = incident;
    open('/incidents/i1', 'VIEWER');
    expect(await screen.findByText(/pas de le résoudre/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Marquer comme résolu' })).toBeNull();
  });
});

describe('règles', () => {
  const defaultRule = {
    id: 'CSS_FAILED',
    description: 'Feuille de style en échec.',
    source: 'network',
    statusMatch: '^5',
    verdict: 'BROKEN',
    incidentType: 'CSS_FAILED',
  };
  const ownRule = {
    id: 'db1',
    organizationId: 'o1',
    ruleId: 'IGNORE_CHAT',
    description: 'Bruit du chat.',
    source: 'console',
    resourceType: null,
    urlMatch: null,
    textMatch: 'chat',
    statusMatch: null,
    firstPartyOnly: null,
    minCount: null,
    domCheck: null,
    verdict: 'IGNORE',
    incidentType: null,
    isActive: true,
  };

  beforeEach(() => {
    answers['GET /rules'] = pageOf([ownRule]);
    answers['GET /default-rules'] = { data: [defaultRule] };
  });

  it('désactive une règle par défaut par une copie inactive', async () => {
    answers['POST /rules'] = {};
    const user = open('/rules', 'ADMIN');
    const defaults = await screen.findByRole('region', { name: 'Règles par défaut' });
    await user.click(within(defaults).getByRole('button', { name: 'Désactiver' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Désactiver' }));
    await waitFor(() => expect(posts('/rules')).toHaveLength(1));
    const { id, ...conditions } = defaultRule;
    expect(posts('/rules')[0].body).toEqual({ ...conditions, ruleId: id, isActive: false });
  });

  it('efface un champ vidé avec null, sans renvoyer les champs interdits', async () => {
    answers['PATCH /rules/db1'] = {};
    const user = open('/rules');
    await user.click(await screen.findByRole('button', { name: 'Modifier' }));
    await user.clear(screen.getByLabelText('Texte de l’erreur'));
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'PATCH')).toBe(true));
    const body = calls.find((call) => call.method === 'PATCH')!.body as Record<string, unknown>;
    expect(body.textMatch).toBeNull();
    expect(body).not.toHaveProperty('ruleId');
    expect(body).not.toHaveProperty('organizationId');
  });

  it('vérifie un fichier avant de l’importer', async () => {
    answers['POST /rules/import'] = (call: Call) => {
      const { dryRun } = call.body as Record<string, string>;
      return {
        dryRun: dryRun === 'true',
        sheets: [],
        sheet: null,
        total: 2,
        created: 1,
        updated: 0,
        acceptedRows: [{ line: 2, ruleId: 'A', description: 'Bruit', action: 'CREATE' }],
        rejectedRows: [{ line: 3, value: 'B', code: 'INVALID', reason: 'Résultat inconnu.' }],
      };
    };
    const user = open('/rules', 'ADMIN');
    await user.click(await screen.findByRole('button', { name: 'Importer des règles' }));
    const check = screen.getByRole('button', { name: 'Vérifier le fichier' }) as HTMLButtonElement;
    expect(check.disabled).toBe(true);
    await user.upload(screen.getByLabelText('Choisir un fichier'), new File(['x'], 'regles.csv'));
    await user.click(check);
    expect(await screen.findByText('Résultat inconnu.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Importer' }));
    expect(await screen.findByText(/1 règle créée/)).toBeTruthy();
    expect(posts('/rules/import').map((call) => call.body)).toMatchObject([
      { dryRun: 'true', updateExisting: 'false' },
      { dryRun: 'false', updateExisting: 'false' },
    ]);
    await waitFor(() =>
      expect(calls.filter((call) => call.path.startsWith('/rules?'))).toHaveLength(2),
    );
  });

  it('est en lecture seule pour un opérateur', async () => {
    open('/rules', 'OPERATOR');
    expect(await screen.findByText('Bruit du chat.')).toBeTruthy();
    for (const name of ['Nouvelle règle', 'Importer des règles', 'Modifier', 'Supprimer', 'Personnaliser']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });
});

describe('organisation et membres', () => {
  const member = (id: string, role: MembershipRole, email: string) => ({
    id,
    role,
    createdAt: '2026-12-01T10:00:00Z',
    user: { id: `user-${id}`, email, isActive: true },
  });

  beforeEach(() => {
    answers['GET /organization'] = {
      id: 'o1',
      name: 'Exemple',
      slug: 'exemple',
      maxUrlsPerSite: 10,
      maxSitesPerCycle: 20,
      checkIntervalMinutes: 60,
      recheckDelayMinutes: 5,
      failureThreshold: 2,
      emailNotificationsEnabled: true,
      webhookNotificationsEnabled: false,
    };
    answers['GET /organization/webhook-tokens'] = { data: [] };
    answers['GET /organization/notification-emails'] = {
      data: [
        { id: 'admin', email: 'chef@exemple.test', isActive: true, isAdmin: true },
        { id: 'e1', email: 'equipe@exemple.test', isActive: true, isAdmin: false },
      ],
    };
  });

  it('un administrateur retire un membre, mais ne change pas les rôles', async () => {
    answers['GET /members'] = pageOf([
      member('m0', 'OWNER', 'chef@exemple.test'),
      member('m1', 'ADMIN', 'moi@exemple.test'),
      member('m2', 'VIEWER', 'autre@exemple.test'),
    ]);
    answers['DELETE /members/m2'] = { deleted: true };
    const user = open('/organization', 'ADMIN');
    await screen.findByText('autre@exemple.test');
    expect(screen.queryByRole('combobox')).toBeNull();
    const removals = screen.getAllByRole('button', { name: 'Retirer' });
    expect(removals).toHaveLength(1);
    await user.click(removals[0]);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Retirer' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'DELETE')).toBe(true));
  });

  it('prépare l’export au clic et explique un échec', async () => {
    answers['GET /members'] = pageOf([]);
    answers['GET /organization/notifications.csv'] = new Failure(500, 'Export impossible.');
    const user = open('/organization', 'ADMIN');
    const button = await screen.findByRole('button', { name: 'Exporter les contrôles (CSV)' });
    const exports = () => calls.filter((call) => call.path.endsWith('.csv')).length;
    expect(exports()).toBe(0);
    await user.click(button);
    expect(await screen.findByText('Export impossible.')).toBeTruthy();

    answers['GET /organization/notifications.csv'] = 'date_cycle';
    const createObjectURL = vi.fn(() => 'blob:export');
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await user.click(button);
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Export impossible.')).toBeNull();
    click.mockRestore();
  });

  it('active un canal sans toucher aux autres réglages et montre le jeton une fois', async () => {
    answers['GET /members'] = pageOf([]);
    answers['PATCH /organization'] = {};
    answers['POST /organization/webhook-tokens'] = { id: 't1', token: 'bwd_secret' };
    const user = open('/organization', 'ADMIN');
    await user.click(await screen.findByLabelText('Notifications par webhook'));
    await waitFor(() =>
      expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({
        webhookNotificationsEnabled: true,
      }),
    );
    await user.click(await screen.findByRole('button', { name: 'Créer un jeton' }));
    await user.type(screen.getByLabelText(/Nom du programme/), 'Supervision');
    await user.click(screen.getByRole('button', { name: 'Créer' }));
    expect(await screen.findByDisplayValue('bwd_secret')).toBeTruthy();
    expect(posts('/organization/webhook-tokens')[0].body).toEqual({ name: 'Supervision' });
    await user.click(screen.getByRole('button', { name: 'J’ai copié le jeton' }));
    await waitFor(() => expect(screen.queryByDisplayValue('bwd_secret')).toBeNull());
  });

  it('gère les destinataires ; celui de l’administrateur ne se supprime pas', async () => {
    const path = '/organization/notification-emails';
    answers['GET /members'] = pageOf([]);
    answers[`POST ${path}`] = new Failure(409, 'Cette adresse est déjà dans la liste.');
    answers[`PATCH ${path}/admin`] = {};
    answers[`DELETE ${path}/e1`] = { deleted: true };
    const user = open('/organization', 'ADMIN');
    expect(await screen.findByRole('button', { name: 'Supprimer equipe@exemple.test' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Supprimer chef@exemple.test' })).toBeNull();

    const input = screen.getByLabelText(/Adresse courriel/) as HTMLInputElement;
    const add = screen.getByRole('button', { name: 'Ajouter l’adresse' });
    await user.type(input, 'equipe@exemple.test');
    await user.click(add);
    expect(await screen.findByText('Cette adresse est déjà dans la liste.')).toBeTruthy();
    expect(input.value).toBe('equipe@exemple.test');
    answers[`POST ${path}`] = {};
    await user.click(add);
    await waitFor(() => expect(input.value).toBe(''));
    expect(posts(path)[1].body).toEqual({ email: 'equipe@exemple.test' });

    await user.click(screen.getByLabelText('Envoyer les courriels à chef@exemple.test'));
    await waitFor(() =>
      expect(calls.find((call) => call.method === 'PATCH')).toMatchObject({
        path: `${path}/admin`,
        body: { isActive: false },
      }),
    );
    const removal = screen.getByRole('button', { name: 'Supprimer equipe@exemple.test' });
    await waitFor(() => expect((removal as HTMLButtonElement).disabled).toBe(false));
    await user.click(removal);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Supprimer' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'DELETE')).toBe(true));
  });

  it('masque l’adresse du propriétaire quand l’API ne la donne pas', async () => {
    answers['GET /members'] = pageOf([
      { ...member('m0', 'OWNER', ''), user: { id: 'u0', email: null, isActive: true } },
    ]);
    answers['GET /organization/notification-emails'] = {
      data: [{ id: 'admin', email: null, isActive: true, isAdmin: true }],
    };
    open('/organization', 'ADMIN');
    await waitFor(() =>
      expect(screen.getAllByText('Propriétaire (adresse masquée)')).toHaveLength(2),
    );
  });

  it('un lecteur consulte sans modifier', async () => {
    answers['GET /members'] = pageOf([member('m1', 'VIEWER', 'moi@exemple.test')]);
    open('/organization', 'VIEWER');
    const name = (await screen.findByLabelText(/Nom de l’organisation/)) as HTMLInputElement;
    expect(name.disabled).toBe(true);
    const email = screen.getByLabelText('Notifications par courriel') as HTMLInputElement;
    expect(email.disabled).toBe(true);
    for (const label of ['Enregistrer', 'Créer un jeton', 'Ajouter un membre', 'Créer une organisation']) {
      expect(screen.queryByRole('button', { name: label })).toBeNull();
    }
    expect(screen.queryByRole('button', { name: /Exporter/ })).toBeNull();
  });
});

describe('paramètres généraux', () => {
  const setting = (key: string, label: string, type: string, change: object = {}) => ({
    key,
    label,
    type,
    group: 'Envoi des courriels',
    value: '',
    defaultValue: '',
    isSet: false,
    isCustom: false,
    isUnreadable: false,
    ...change,
  });
  const onlySmtp = { showWhen: { key: 'MAIL_PROVIDER', values: ['smtp'] } };
  const settings = (provider: string) => ({
    secretsAvailable: true,
    data: [
      setting('MAIL_PROVIDER', 'Mode d’envoi', 'select', {
        value: provider,
        isCustom: provider === 'smtp',
        options: [
          { value: 'smtp', label: 'Serveur SMTP' },
          { value: 'disabled', label: 'Aucun envoi' },
        ],
      }),
      setting('SMTP_HOST', 'Serveur SMTP', 'text', onlySmtp),
      setting('SMTP_PASSWORD', 'Mot de passe SMTP', 'secret', {
        ...onlySmtp,
        value: null,
        isSet: true,
      }),
    ],
  });

  it('n’envoie que les valeurs modifiées et teste l’envoi', async () => {
    answers['GET /settings'] = settings('disabled');
    answers['PATCH /settings'] = settings('smtp');
    answers['POST /settings/test-mail'] = new Failure(502, 'Le courriel n’est pas parti : refusé');
    const user = open('/settings');
    const provider = await screen.findByRole('combobox', { name: 'Mode d’envoi' });
    expect(screen.queryByLabelText('Mot de passe SMTP')).toBeNull();
    await user.click(provider);
    await user.click(screen.getByRole('option', { name: 'Serveur SMTP' }));
    await user.type(screen.getByRole('textbox', { name: 'Serveur SMTP' }), 'smtp.exemple.test');
    expect(screen.getByText(/Laissez vide pour le conserver/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() =>
      expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({
        values: { MAIL_PROVIDER: 'smtp', SMTP_HOST: 'smtp.exemple.test' },
      }),
    );
    expect(await screen.findByText('Paramètres enregistrés.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Envoyer un essai' }));
    expect(await screen.findByText('Le courriel n’est pas parti : refusé')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Rétablir les valeurs d’origine' }));
    await waitFor(() =>
      expect(calls.filter((call) => call.method === 'PATCH')[1]?.body).toEqual({
        values: { MAIL_PROVIDER: null },
      }),
    );
  });

  it('est fermé aux autres rôles', async () => {
    open('/settings', 'ADMIN');
    expect(await screen.findByText('Accueil')).toBeTruthy();
    expect(calls).toHaveLength(0);
  });
});

describe('suppressions définitives', () => {
  const organization = {
    id: 'o1', name: 'Exemple', slug: 'exemple', isDefault: false, maxUrlsPerSite: 3,
    maxSitesPerCycle: 10, checkIntervalMinutes: 60, recheckDelayMinutes: 2, failureThreshold: 2,
    emailNotificationsEnabled: true, webhookNotificationsEnabled: false,
  };
  beforeEach(() => {
    answers['GET /sites'] = pageOf([site('a'), site('b')]);
    answers['GET /organization'] = () => organization;
    answers['GET /members'] = pageOf([]);
    answers['GET /organization/notification-emails'] = { data: [] };
    answers['GET /organization/webhook-tokens'] = { data: [] };
  });

  it('supprime un site, puis vide la liste, après confirmation', async () => {
    answers['DELETE /sites/a/permanent'] = {};
    answers['POST /organization/clear-sites'] = {};
    const user = open('/sites', 'ADMIN');
    await user.click(await screen.findByRole('button', { name: 'Supprimer Site a' }));
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Supprimer définitivement' }));
    expect(await screen.findByText('Le site « Site a » a été supprimé.')).toBeTruthy();
    expect(calls.filter((call) => call.method === 'DELETE').map((call) => call.path)).toEqual([
      '/sites/a/permanent',
    ]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(await screen.findByRole('button', { name: 'Vider la liste' }));
    await user.click(screen.getByRole('button', { name: 'Supprimer tous les sites' }));
    await waitFor(() =>
      expect(posts('/organization/clear-sites').map((call) => call.body)).toEqual([
        { organizationId: 'o1' },
      ]),
    );
  });

  it('ne propose aucune suppression à un opérateur', async () => {
    open('/sites', 'OPERATOR');
    await screen.findByText('Site a');
    expect(screen.queryByRole('button', { name: /Supprimer|Vider/ })).toBeNull();
  });

  it('demande le mot de passe et recharge les réglages après la réinitialisation', async () => {
    answers['POST /organization/reset'] = (call: Call) =>
      (call.body as { password: string }).password === 'bon'
        ? {}
        : new Failure(403, 'Mot de passe incorrect.');
    const user = open('/organization', 'ADMIN');
    await user.click(await screen.findByRole('button', { name: 'Réinitialiser l’organisation' }));
    const confirm = screen.getByRole('button', { name: 'Tout réinitialiser' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    const password = screen.getByLabelText(/Votre mot de passe/);
    await user.type(password, 'non');
    await user.click(confirm);
    expect(await screen.findByText('Mot de passe incorrect.')).toBeTruthy();

    await user.clear(password);
    await user.type(password, 'bon');
    organization.maxUrlsPerSite = 10;
    await user.click(confirm);
    await waitFor(() =>
      expect((screen.getByLabelText(/Pages actives par site/) as HTMLInputElement).value).toBe('10'),
    );
    expect(posts('/organization/reset').at(-1)?.body).toEqual({
      organizationId: 'o1',
      password: 'bon',
    });
  });

  it('réserve la suppression d’une organisation au propriétaire, hors organisation par défaut', async () => {
    const name = 'Supprimer l’organisation';
    open('/organization', 'ADMIN');
    await screen.findByText('Zone sensible');
    expect(screen.queryByRole('button', { name })).toBeNull();
    cleanup();
    open('/organization');
    expect(await screen.findByRole('button', { name })).toBeTruthy();
    cleanup();
    answers['GET /organization'] = { ...organization, isDefault: true };
    open('/organization');
    await screen.findByText('Zone sensible');
    expect(screen.queryByRole('button', { name })).toBeNull();
  });
});
