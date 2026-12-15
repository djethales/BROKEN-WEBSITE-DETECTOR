import { useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import {
  organizationApi,
  webhookTokensApi,
  type Organization,
  type WebhookToken,
} from '../api';
import { formatDateTime } from '../presentation';
import { ConfirmDialog, EmptyState, errorMessage, LoadState, Panel, useLoad } from '../ui';

const webhookUrl = `${window.location.origin}/api/v1/webhooks/notifications`;

function CreateTokenDialog({ onCreated, onClose }: { onCreated: () => void; onClose: () => void }) {
  const [name, setName] = useState('');
  const [token, setToken] = useState('');
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      setToken((await webhookTokensApi.create(name.trim())).token);
      onCreated();
    } catch (saveError: unknown) {
      setError(errorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
      setError('');
    } catch {
      setError('Copie impossible. Sélectionnez le jeton et copiez-le.');
    }
  }

  if (token) {
    // Pas de fermeture par un clic à côté : le jeton serait perdu.
    return (
      <Dialog open fullWidth maxWidth="sm">
        <DialogTitle>Jeton créé</DialogTitle>
        <DialogContent className="site-form">
          <Alert severity="warning">
            Copiez ce jeton maintenant : il ne sera plus affiché. Gardez-le secret.
          </Alert>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            fullWidth
            label="Jeton"
            value={token}
            onFocus={(event) => event.target.select()}
            slotProps={{ htmlInput: { readOnly: true } }}
          />
        </DialogContent>
        <DialogActions className="dialog-actions">
          <Button className="filter-submit" onClick={() => void copy()}>
            {copied ? 'Copié' : 'Copier'}
          </Button>
          <Button className="primary-action" onClick={onClose}>
            J’ai copié le jeton
          </Button>
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <Box component="form" onSubmit={(event: FormEvent) => void submit(event)}>
        <DialogTitle>Créer un jeton</DialogTitle>
        <DialogContent className="site-form">
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            autoFocus
            required
            fullWidth
            label="Nom du programme"
            value={name}
            onChange={(event) => setName(event.target.value)}
            helperText="Créez un jeton par programme pour pouvoir les supprimer séparément."
            slotProps={{ htmlInput: { maxLength: 80 } }}
          />
        </DialogContent>
        <DialogActions className="dialog-actions">
          <Button className="cancel-action" disabled={saving} onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" className="primary-action" disabled={saving || !name.trim()}>
            {saving ? 'Création…' : 'Créer'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

function WebhookTokens() {
  const tokens = useLoad('webhook-tokens', webhookTokensApi.list);
  const [creating, setCreating] = useState(false);
  const [removal, setRemoval] = useState<WebhookToken | null>(null);

  return (
    <>
      <Box className="data-row">
        <Box className="row-copy">
          <strong>Jetons du webhook</strong>
          <small>
            Le programme externe envoie un POST à {webhookUrl} avec l’en-tête « Authorization: Bearer
            jeton ». Il reçoit le résultat des sites du dernier cycle terminé.
          </small>
        </Box>
        <Button className="filter-submit" onClick={() => setCreating(true)}>
          Créer un jeton
        </Button>
      </Box>
      <LoadState state={tokens} label="Chargement des jetons">
        {({ data }) =>
          data.length === 0 ? (
            <EmptyState title="Aucun jeton">
              Créez un jeton pour connecter un programme externe.
            </EmptyState>
          ) : (
            data.map((token) => (
              <Box className="data-row" key={token.id}>
                <Box className="row-copy">
                  <strong>{token.name}</strong>
                  <small>
                    Se termine par {token.preview} · créé le {formatDateTime(token.createdAt)} ·{' '}
                    {token.lastUsedAt
                      ? `dernier appel le ${formatDateTime(token.lastUsedAt)}`
                      : 'jamais utilisé'}
                  </small>
                </Box>
                <Button className="filter-submit" onClick={() => setRemoval(token)}>
                  Supprimer
                </Button>
              </Box>
            ))
          )
        }
      </LoadState>
      {creating && (
        <CreateTokenDialog onCreated={tokens.reload} onClose={() => setCreating(false)} />
      )}
      {removal && (
        <ConfirmDialog
          title="Supprimer ce jeton ?"
          confirmLabel="Supprimer"
          danger
          onConfirm={async () => {
            await webhookTokensApi.remove(removal.id);
            tokens.reload();
          }}
          onClose={() => setRemoval(null)}
        >
          Le programme « {removal.name} » ne pourra plus lire les notifications.
        </ConfirmDialog>
      )}
    </>
  );
}

const channels = [
  {
    key: 'emailNotificationsEnabled',
    label: 'Notifications par courriel',
    help: 'Un message à l’ouverture et à la fin de chaque incident.',
  },
  {
    key: 'webhookNotificationsEnabled',
    label: 'Notifications par webhook',
    help: 'Un programme externe lit le résultat de chaque cycle terminé après l’activation.',
  },
] as const;

export function NotificationsPanel({
  organization,
  editable,
  onSaved,
}: {
  organization: Organization;
  editable: boolean;
  onSaved: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function toggle(key: (typeof channels)[number]['key'], enabled: boolean) {
    setSaving(true);
    setError('');
    try {
      await organizationApi.update({ [key]: enabled });
      onSaved();
    } catch (saveError: unknown) {
      setError(errorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel title="Notifications" subtitle="Activez un canal, les deux ou aucun.">
      {error && (
        <Alert severity="error" className="inline-alert">
          {error}
        </Alert>
      )}
      {channels.map(({ key, label, help }) => (
        <Box className="data-row" key={key}>
          <Box className="row-copy">
            <FormControlLabel
              control={
                <Switch
                  checked={organization[key]}
                  disabled={!editable || saving}
                  onChange={(event) => void toggle(key, event.target.checked)}
                />
              }
              label={label}
            />
            <small>{help}</small>
          </Box>
        </Box>
      ))}
      {!organization.emailNotificationsEnabled && !organization.webhookNotificationsEnabled && (
        <Typography className="run-error">
          Aucun canal actif : personne ne sera prévenu en cas de panne.
        </Typography>
      )}
      {editable && <WebhookTokens />}
    </Panel>
  );
}
