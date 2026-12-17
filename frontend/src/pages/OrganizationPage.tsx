import { useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Snackbar,
  Stack,
  TextField,
} from '@mui/material';
import { useOutletContext } from 'react-router-dom';
import { useRefreshUser, useSwitchOrganization } from '../AdminShell';
import {
  membersApi,
  organizationApi,
  type Member,
  type MembershipRole,
  type Organization,
  type SessionUser,
} from '../api';
import {
  ClearHistoryDialog,
  ClearSitesDialog,
  DeleteOrganizationDialog,
  ResetOrganizationDialog,
} from '../deletion';
import { canAdminister, formatDateTime, roleLabel } from '../presentation';
import { ConfirmDialog, errorMessage, LoadState, PageHeading, PaginationBar, Panel, plural, useLoad } from '../ui';
import { NotificationsPanel } from './NotificationsPanel';

type Deletion = 'sites' | 'history' | 'reset' | 'organization';

const deletions: Array<{ key: Deletion; title: string; detail: string; action: string }> = [
  {
    key: 'history',
    title: 'Vider l’historique',
    detail: 'Supprime les contrôles, les incidents et les exécutions terminées. Les sites restent.',
    action: 'Vider',
  },
  {
    key: 'sites',
    title: 'Vider la liste des sites',
    detail: 'Supprime tous les sites et leur historique.',
    action: 'Vider',
  },
  {
    key: 'reset',
    title: 'Réinitialiser l’organisation',
    detail: 'Supprime toutes les données et garde les membres. Votre mot de passe est demandé.',
    action: 'Réinitialiser',
  },
  {
    key: 'organization',
    title: 'Supprimer l’organisation',
    detail: 'Supprime les données et les comptes liés. Votre mot de passe est demandé.',
    action: 'Supprimer',
  },
];

const assignableRoles: MembershipRole[] = ['ADMIN', 'OPERATOR', 'VIEWER'];

const settings = [
  { key: 'maxUrlsPerSite', label: 'Pages actives par site (maximum)', min: 1, max: 50 },
  { key: 'maxSitesPerCycle', label: 'Sites contrôlés par passage (maximum)', min: 1, max: 100 },
  { key: 'checkIntervalMinutes', label: 'Délai entre deux contrôles (minutes)', min: 1, max: 10080 },
  { key: 'recheckDelayMinutes', label: 'Délai de revérification après un échec (minutes)', min: 1, max: 1440 },
  { key: 'failureThreshold', label: 'Échecs à la suite avant de signaler une panne', min: 1, max: 10 },
] as const;

type SettingKey = (typeof settings)[number]['key'];

function SettingsForm({
  organization,
  editable,
  onSaved,
}: {
  organization: Organization;
  editable: boolean;
  onSaved: () => void;
}) {
  const [name, setName] = useState(organization.name);
  const [values, setValues] = useState(
    () =>
      Object.fromEntries(settings.map(({ key }) => [key, String(organization[key])])) as Record<
        SettingKey,
        string
      >,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await organizationApi.update({
        name: name.trim(),
        ...(Object.fromEntries(
          settings.map(({ key }) => [key, Number(values[key])]),
        ) as Record<SettingKey, number>),
      });
      onSaved();
    } catch (saveError: unknown) {
      setError(errorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Box component="form" onSubmit={(event: FormEvent) => void submit(event)}>
      <Box className="form-grid">
        <TextField
          required
          label="Nom de l’organisation"
          value={name}
          disabled={!editable}
          onChange={(event) => setName(event.target.value)}
          slotProps={{ htmlInput: { maxLength: 120 } }}
        />
        <TextField label="Nom court" value={organization.slug} disabled helperText="Non modifiable." />
        {settings.map(({ key, label, min, max }) => (
          <TextField
            key={key}
            required
            type="number"
            label={label}
            value={values[key]}
            disabled={!editable}
            onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))}
            helperText={`De ${min} à ${max.toLocaleString('fr-FR')}.`}
            slotProps={{ htmlInput: { min, max, step: 1 } }}
          />
        ))}
      </Box>
      {error && (
        <Alert severity="error" className="inline-alert">
          {error}
        </Alert>
      )}
      {editable && (
        <Box className="form-actions">
          <Button type="submit" className="primary-action" disabled={saving || !name.trim()}>
            {saving ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </Box>
      )}
    </Box>
  );
}

function AddMemberDialog({ onAdded, onClose }: { onAdded: () => void; onClose: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<MembershipRole>('VIEWER');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await membersApi.add({ email: email.trim(), role, ...(password ? { password } : {}) });
      onAdded();
      onClose();
    } catch (saveError: unknown) {
      setError(errorMessage(saveError));
      setSaving(false);
    }
  }

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <Box component="form" onSubmit={(event: FormEvent) => void submit(event)}>
        <DialogTitle>Ajouter un membre</DialogTitle>
        <DialogContent className="site-form">
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            autoFocus
            required
            fullWidth
            type="email"
            label="Adresse courriel"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            slotProps={{ htmlInput: { maxLength: 320, autoComplete: 'off' } }}
          />
          <TextField
            fullWidth
            select
            label="Rôle"
            value={role}
            onChange={(event) => setRole(event.target.value as MembershipRole)}
          >
            {assignableRoles.map((value) => (
              <MenuItem key={value} value={value}>
                {roleLabel(value)}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            fullWidth
            type="password"
            label="Mot de passe temporaire"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            helperText="Au moins 12 caractères. Obligatoire pour un nouveau compte ; sans effet si la personne a déjà un compte."
            slotProps={{ htmlInput: { minLength: 12, maxLength: 128, autoComplete: 'new-password' } }}
          />
        </DialogContent>
        <DialogActions className="dialog-actions">
          <Button className="cancel-action" disabled={saving} onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" className="primary-action" disabled={saving || !email.trim()}>
            {saving ? 'Ajout…' : 'Ajouter'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

function CreateOrganizationDialog({
  onCreated,
  onClose,
}: {
  onCreated: (organization: Organization) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      onCreated(await organizationApi.create({ name: name.trim(), slug: slug.trim() }));
      onClose();
    } catch (saveError: unknown) {
      setError(errorMessage(saveError));
      setSaving(false);
    }
  }

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <Box component="form" onSubmit={(event: FormEvent) => void submit(event)}>
        <DialogTitle>Créer une organisation</DialogTitle>
        <DialogContent className="site-form">
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            autoFocus
            required
            fullWidth
            label="Nom"
            value={name}
            onChange={(event) => setName(event.target.value)}
            slotProps={{ htmlInput: { maxLength: 120 } }}
          />
          <TextField
            required
            fullWidth
            label="Nom court"
            value={slug}
            onChange={(event) => setSlug(event.target.value)}
            helperText="De 3 à 63 caractères : lettres minuscules, chiffres et tirets."
            slotProps={{ htmlInput: { minLength: 3, maxLength: 63 } }}
          />
        </DialogContent>
        <DialogActions className="dialog-actions">
          <Button className="cancel-action" disabled={saving} onClick={onClose}>
            Annuler
          </Button>
          <Button
            type="submit"
            className="primary-action"
            disabled={saving || !name.trim() || !slug.trim()}
          >
            {saving ? 'Création…' : 'Créer'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

export function OrganizationPage() {
  const user = useOutletContext<SessionUser>();
  const refreshUser = useRefreshUser();
  const switchOrganization = useSwitchOrganization();
  const editable = canAdminister(user.role);
  const isOwner = user.role === 'OWNER';
  const [page, setPage] = useState(1);
  const [dataVersion, setDataVersion] = useState(0);
  const organization = useLoad(`organization|${dataVersion}`, organizationApi.get);
  const members = useLoad(String(page), () => membersApi.list({ page, pageSize: 20 }));
  const [dialog, setDialog] = useState<'member' | 'organization' | null>(null);
  const [removal, setRemoval] = useState<Member | null>(null);
  const [roleChange, setRoleChange] = useState<{ member: Member; role: MembershipRole } | null>(null);
  const [deletion, setDeletion] = useState<Deletion | null>(null);
  const [notice, setNotice] = useState('');
  const [created, setCreated] = useState<Organization | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');

  async function exportChecks() {
    setExporting(true);
    setExportError('');
    try {
      const url = URL.createObjectURL(await organizationApi.exportChecks());
      const link = document.createElement('a');
      link.href = url;
      link.download = `controles-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      // Laisse au navigateur le temps de commencer l'enregistrement.
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (downloadError: unknown) {
      setExportError(errorMessage(downloadError));
    } finally {
      setExporting(false);
    }
  }

  return (
    <Stack className="sites-page" spacing={2.25}>
      <PageHeading
        kicker="ADMINISTRATION"
        title="Organisation"
        subtitle="Réglages de la surveillance et personnes ayant accès à cet espace."
      >
        {editable && (
          <Button
            className="filter-submit"
            disabled={exporting}
            onClick={() => void exportChecks()}
          >
            {exporting ? 'Préparation du fichier…' : 'Exporter les contrôles (CSV)'}
          </Button>
        )}
        {isOwner && (
          <Button className="filter-submit" onClick={() => setDialog('organization')}>
            Créer une organisation
          </Button>
        )}
      </PageHeading>
      {created && (
        <Alert
          severity="success"
          onClose={() => setCreated(null)}
          action={
            <Button color="inherit" size="small" onClick={() => void switchOrganization(created.id)}>
              Ouvrir
            </Button>
          }
        >
          Organisation « {created.name} » créée. Ouvrez-la pour la régler et y ajouter des membres.
        </Alert>
      )}
      {exportError && <Alert severity="error">{exportError}</Alert>}
      {!editable && (
        <Alert severity="info">
          Seuls les propriétaires et les administrateurs peuvent modifier ces informations.
        </Alert>
      )}

      <Panel title="Réglages">
        <LoadState state={organization} label="Chargement de l’organisation">
          {(data) => (
            <SettingsForm
              organization={data}
              editable={editable}
              onSaved={() => {
                setNotice('Réglages enregistrés.');
                organization.reload();
                // Le nom affiché dans le menu peut avoir changé ; un échec ici est sans gravité.
                refreshUser().catch(() => undefined);
              }}
            />
          )}
        </LoadState>
      </Panel>

      {organization.data && (
        <NotificationsPanel
          organization={organization.data}
          editable={editable}
          onSaved={() => {
            setNotice('Notifications modifiées.');
            organization.reload();
          }}
        />
      )}

      <Panel
        title="Membres"
        subtitle={members.data ? plural(members.data.pagination.total, 'membre') : undefined}
        action={
          editable && (
            <Button className="primary-action" onClick={() => setDialog('member')}>
              Ajouter un membre
            </Button>
          )
        }
      >
        <LoadState state={members} label="Chargement des membres">
          {(result) => (
            <>
              {result.data.map((member) => {
                const isSelf = member.id === user.membershipId;
                const locked = member.role === 'OWNER' || isSelf;
                return (
                  <Box className="data-row" key={member.id}>
                    <Box className="row-copy">
                      <strong>
                        {member.user.email ?? 'Propriétaire (adresse masquée)'}
                        {isSelf && ' (vous)'}
                      </strong>
                      <small>
                        Membre depuis le {formatDateTime(member.createdAt)}
                        {!member.user.isActive && ' · compte désactivé'}
                      </small>
                    </Box>
                    <Box className="row-actions">
                      {isOwner && !locked ? (
                        <TextField
                          select
                          size="small"
                          value={member.role}
                          slotProps={{
                            select: { inputProps: { 'aria-label': `Rôle de ${member.user.email}` } },
                          }}
                          onChange={(event) =>
                            setRoleChange({ member, role: event.target.value as MembershipRole })
                          }
                        >
                          {assignableRoles.map((role) => (
                            <MenuItem key={role} value={role}>
                              {roleLabel(role)}
                            </MenuItem>
                          ))}
                        </TextField>
                      ) : (
                        <span>{roleLabel(member.role)}</span>
                      )}
                      {editable && !locked && (
                        <Button className="filter-submit" onClick={() => setRemoval(member)}>
                          Retirer
                        </Button>
                      )}
                    </Box>
                  </Box>
                );
              })}
              <PaginationBar
                pagination={result.pagination}
                disabled={members.loading}
                onChange={setPage}
              />
            </>
          )}
        </LoadState>
      </Panel>

      {editable && organization.data && (
        <Panel title="Zone sensible" subtitle="Ces suppressions sont définitives.">
          {deletions
            .filter(
              ({ key }) =>
                key !== 'organization' ||
                (isOwner && user.isPlatformOwner && organization.data?.isDefault === false),
            )
            .map(({ key, title, detail, action }) => (
              <Box className="data-row" key={key}>
                <Box className="row-copy">
                  <strong>{title}</strong>
                  <small>{detail}</small>
                </Box>
                <Box className="row-actions">
                  <Button
                    color="error"
                    variant="outlined"
                    aria-label={title}
                    onClick={() => setDeletion(key)}
                  >
                    {action}
                  </Button>
                </Box>
              </Box>
            ))}
        </Panel>
      )}

      {deletion === 'history' && (
        <ClearHistoryDialog onDone={setNotice} onClose={() => setDeletion(null)} />
      )}
      {deletion === 'sites' && (
        <ClearSitesDialog onDone={setNotice} onClose={() => setDeletion(null)} />
      )}
      {deletion === 'reset' && (
        <ResetOrganizationDialog
          onDone={(message) => {
            setNotice(message);
            // Recharge aussi les formulaires, qui gardent sinon les anciens réglages.
            setDataVersion((version) => version + 1);
          }}
          onClose={() => setDeletion(null)}
        />
      )}
      {deletion === 'organization' && (
        <DeleteOrganizationDialog onClose={() => setDeletion(null)} />
      )}

      {dialog === 'member' && (
        <AddMemberDialog
          onAdded={() => {
            setNotice('Membre ajouté.');
            members.reload();
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'organization' && (
        <CreateOrganizationDialog
          onCreated={(organization) => {
            setCreated(organization);
            // Ajoute la nouvelle organisation au menu de choix ; un échec ici est sans gravité.
            refreshUser().catch(() => undefined);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {roleChange && (
        <ConfirmDialog
          title="Changer le rôle ?"
          confirmLabel="Changer le rôle"
          onConfirm={async () => {
            await membersApi.updateRole(roleChange.member.id, roleChange.role);
            setNotice('Rôle modifié.');
            members.reload();
          }}
          onClose={() => setRoleChange(null)}
        >
          {roleChange.member.user.email} passera de « {roleLabel(roleChange.member.role)} » à «{' '}
          {roleLabel(roleChange.role)} ».
        </ConfirmDialog>
      )}
      {removal && (
        <ConfirmDialog
          title="Retirer ce membre ?"
          confirmLabel="Retirer"
          danger
          onConfirm={async () => {
            await membersApi.remove(removal.id);
            setNotice('Membre retiré.');
            if (members.data?.data.length === 1 && page > 1) {
              setPage(page - 1);
            } else {
              members.reload();
            }
          }}
          onClose={() => setRemoval(null)}
        >
          {removal.user.email} n’aura plus accès à cette organisation.
        </ConfirmDialog>
      )}
      <Snackbar
        open={Boolean(notice)}
        autoHideDuration={4500}
        onClose={() => setNotice('')}
        message={notice}
      />
    </Stack>
  );
}
