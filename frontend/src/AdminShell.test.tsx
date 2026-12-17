import { cleanup, configure, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AdminShell } from './AdminShell';
import { OrganizationPage } from './pages/OrganizationPage';

// Le premier rendu de MUI peut dépasser la seconde accordée par défaut.
configure({ asyncUtilTimeout: 4000 });
vi.setConfig({ testTimeout: 20_000 });

const names: Record<string, string> = { o1: 'Alpha', o2: 'Beta' };
let available: string[];
let current: string;
let refuseSwitch: boolean;
let switches: unknown[];
let deleted: unknown;
let platformOwner = true;

const session = () => ({
  userId: 'u1',
  email: 'moi@exemple.test',
  membershipId: `m-${current}`,
  organizationId: current,
  organizationName: names[current],
  role: 'OWNER',
  isPlatformOwner: platformOwner,
});
const organization = (id: string) => ({
  id,
  isDefault: id === 'o1',
  name: names[id],
  slug: id,
  maxUrlsPerSite: 10,
  maxSitesPerCycle: 10,
  checkIntervalMinutes: 60,
  recheckDelayMinutes: 2,
  failureThreshold: 2,
  emailNotificationsEnabled: true,
  webhookNotificationsEnabled: false,
});
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

beforeEach(() => {
  available = ['o1', 'o2'];
  current = 'o1';
  refuseSwitch = false;
  switches = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const key = `${init.method} ${url.replace('/api/v1', '').split('?')[0]}`;
    switch (key) {
      case 'GET /auth/me':
        return json(session());
      case 'GET /auth/organizations':
        return json({ data: available.map((id) => ({ id, name: names[id], role: 'OWNER' })) });
      case 'POST /auth/switch-organization': {
        const body = JSON.parse(String(init.body)) as { organizationId: string };
        switches.push(body);
        if (refuseSwitch) {
          return json({ message: 'Vous n’avez pas accès à cette organisation.' }, 403);
        }
        current = body.organizationId;
        return json(session());
      }
      case 'GET /organization':
        return json(organization(current));
      case 'POST /organization/delete':
        deleted = JSON.parse(String(init.body));
        available = available.filter((id) => id !== current);
        current = 'o1';
        return json({ organizationId: 'o1' });
      case 'POST /organizations':
        available = ['o1', 'o2'];
        return json(organization('o2'));
      case 'GET /members':
        return json({ data: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } });
      case 'GET /organization/notification-emails':
      case 'GET /organization/webhook-tokens':
        return json({ data: [] });
      default:
        throw new Error(`Appel inattendu : ${key}`);
    }
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open() {
  render(
    <MemoryRouter initialEntries={['/organization']}>
      <Routes>
        <Route element={<AdminShell />}>
          <Route path="/dashboard" element={<p>Accueil</p>} />
          <Route path="/organization" element={<OrganizationPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

it('change d’organisation et revient au tableau de bord', async () => {
  const user = open();
  await user.click(await screen.findByRole('button', { name: /Changer d’organisation.*Alpha/ }));
  await user.click(screen.getByRole('menuitem', { name: /Beta/ }));
  expect(await screen.findByText('Accueil')).toBeTruthy();
  expect(await screen.findByRole('button', { name: /Changer d’organisation.*Beta/ })).toBeTruthy();
  expect(switches).toEqual([{ organizationId: 'o2' }]);
});

it('supprime l’organisation ouverte et revient dans celle par défaut', async () => {
  current = 'o2';
  const user = open();
  await user.click(await screen.findByRole('button', { name: 'Supprimer l’organisation' }));
  await user.type(screen.getByLabelText(/Votre mot de passe/), 'secret');
  const buttons = screen.getAllByRole('button', { name: 'Supprimer l’organisation' });
  await user.click(buttons.at(-1)!);
  expect(await screen.findByText('Accueil')).toBeTruthy();
  expect(deleted).toEqual({ organizationId: 'o2', password: 'secret' });
  // Une seule organisation reste : le menu de choix disparaît.
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: /Changer d’organisation/ })).toBeNull(),
  );
  expect(screen.getAllByText('Alpha').length).toBeGreaterThan(0);
});

it('reste dans l’organisation et explique un refus', async () => {
  refuseSwitch = true;
  const user = open();
  await user.click(await screen.findByRole('button', { name: /Changer d’organisation/ }));
  await user.click(screen.getByRole('menuitem', { name: /Beta/ }));
  expect(await screen.findByText('Vous n’avez pas accès à cette organisation.')).toBeTruthy();
  expect(screen.queryByText('Accueil')).toBeNull();
});

it('ouvre l’organisation qui vient d’être créée', async () => {
  available = ['o1'];
  const user = open();
  await user.click(await screen.findByRole('button', { name: 'Créer une organisation' }));
  expect(screen.queryByRole('button', { name: /Changer d’organisation/ })).toBeNull();
  await user.type(screen.getByRole('textbox', { name: 'Nom' }), 'Beta');
  await user.type(screen.getByRole('textbox', { name: 'Nom court' }), 'beta');
  await user.click(screen.getByRole('button', { name: 'Créer' }));
  await user.click(await screen.findByRole('button', { name: 'Ouvrir' }));
  await waitFor(() => expect(switches).toEqual([{ organizationId: 'o2' }]));
  expect(await screen.findByText('Accueil')).toBeTruthy();
});

it('montre les paramètres généraux au seul propriétaire de l’application', async () => {
  open();
  expect(await screen.findByRole('link', { name: 'Paramètres généraux' })).toBeTruthy();
  cleanup();
  platformOwner = false;
  open();
  await screen.findByRole('link', { name: 'Organisation' });
  expect(screen.queryByRole('link', { name: 'Paramètres généraux' })).toBeNull();
  platformOwner = true;
});

it('suit un changement fait dans un autre onglet', async () => {
  open();
  await screen.findByRole('button', { name: /Changer d’organisation.*Alpha/ });
  current = 'o2';
  const otherTab = new BroadcastChannel('organization-switch');
  otherTab.postMessage('o2');
  expect(await screen.findByRole('button', { name: /Changer d’organisation.*Beta/ })).toBeTruthy();
  expect(await screen.findByText('Accueil')).toBeTruthy();
  otherTab.close();
});
