import { useState, type FormEvent } from 'react';
import { Alert, Box, Button, MenuItem, Snackbar, Stack, TextField } from '@mui/material';
import { Navigate, useOutletContext } from 'react-router-dom';
import { settingsApi, type AppSetting, type SessionUser, type SettingsData } from '../api';
import { errorMessage, LoadState, PageHeading, Panel, useLoad } from '../ui';

type Draft = Record<string, string>;

function SettingField({
  setting,
  value,
  disabled,
  onChange,
}: {
  setting: AppSetting;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const secret = setting.type === 'secret';
  const options = setting.options ?? [];
  const range =
    setting.type === 'number' && setting.min !== undefined && setting.max !== undefined
      ? `De ${setting.min.toLocaleString('fr-FR')} à ${setting.max.toLocaleString('fr-FR')}.`
      : '';
  const secretState = setting.isUnreadable
    ? 'Valeur illisible : saisissez-la de nouveau.'
    : setting.isSet
      ? 'Déjà enregistré. Laissez vide pour le conserver.'
      : 'Non renseigné.';
  const inputTypes: Partial<Record<AppSetting['type'], string>> = {
    secret: 'password',
    number: 'number',
    email: 'email',
    url: 'url',
  };
  return (
    <TextField
      fullWidth
      select={setting.type === 'select'}
      type={inputTypes[setting.type] ?? 'text'}
      label={setting.label}
      value={value}
      disabled={disabled}
      error={setting.isUnreadable && value === ''}
      helperText={[secret && secretState, setting.help, range].filter(Boolean).join(' ')}
      onChange={(event) => onChange(event.target.value)}
      slotProps={{
        htmlInput: {
          ...(secret ? { autoComplete: 'new-password' } : {}),
          ...(setting.type === 'number' ? { min: setting.min, max: setting.max } : {}),
          ...(setting.type === 'number' || setting.type === 'email' || setting.type === 'url'
            ? { required: true }
            : {}),
        },
      }}
    >
      {setting.type === 'select' &&
        [
          ...options,
          // Valeur du fichier de configuration absente des choix proposés.
          ...(options.some((option) => option.value === value) ? [] : [{ value, label: value }]),
        ].map((option) => (
          <MenuItem key={option.value} value={option.value}>
            {option.label}
          </MenuItem>
        ))}
    </TextField>
  );
}

function SettingsGroup({
  title,
  settings,
  secretsAvailable,
  onSaved,
}: {
  title: string;
  settings: AppSetting[];
  secretsAvailable: boolean;
  onSaved: (data: SettingsData, notice: string) => void;
}) {
  const [draft, setDraft] = useState<Draft>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const valueOf = (setting: AppSetting) => draft[setting.key] ?? setting.value ?? '';
  const visible = settings.filter(({ showWhen }) => {
    const controller = showWhen && settings.find((item) => item.key === showWhen.key);
    return !controller || showWhen.values.includes(valueOf(controller));
  });
  const changes = Object.fromEntries(
    visible
      .filter((setting) =>
        setting.type === 'secret'
          ? Boolean(draft[setting.key])
          : valueOf(setting) !== (setting.value ?? ''),
      )
      .map((setting) => [setting.key, valueOf(setting)]),
  );
  const changed = Object.keys(changes).length > 0;
  const custom = settings.filter((setting) => setting.isCustom);

  async function run(values: Record<string, string | null>, notice: string) {
    setBusy(true);
    setError('');
    try {
      const data = await settingsApi.update(values);
      setDraft({});
      onSaved(data, notice);
    } catch (saveError: unknown) {
      setError(errorMessage(saveError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title={title}>
      <Box
        component="form"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void run(changes, 'Paramètres enregistrés.');
        }}
      >
        {error && (
          <Alert severity="error" className="inline-alert">
            {error}
          </Alert>
        )}
        <Box className="form-grid">
          {visible.map((setting) => (
            <SettingField
              key={setting.key}
              setting={setting}
              value={valueOf(setting)}
              disabled={busy || (setting.type === 'secret' && !secretsAvailable)}
              onChange={(value) => setDraft((current) => ({ ...current, [setting.key]: value }))}
            />
          ))}
        </Box>
        <Box className="form-actions">
          <Button type="submit" className="primary-action" disabled={busy || !changed}>
            {busy ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
          {custom.length > 0 && (
            <Button
              className="filter-submit"
              disabled={busy}
              onClick={() =>
                void run(
                  Object.fromEntries(custom.map((setting) => [setting.key, null])),
                  'Valeurs du fichier de configuration rétablies.',
                )
              }
            >
              Rétablir les valeurs d’origine
            </Button>
          )}
        </Box>
      </Box>
    </Panel>
  );
}

function TestMail() {
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function send() {
    setSending(true);
    setResult(null);
    try {
      const { sentTo } = await settingsApi.testMail();
      setResult({ ok: true, text: `Courriel d’essai envoyé à ${sentTo}.` });
    } catch (sendError: unknown) {
      setResult({ ok: false, text: errorMessage(sendError) });
    } finally {
      setSending(false);
    }
  }

  return (
    <Panel
      title="Tester l’envoi"
      subtitle="Envoie un courriel à votre adresse avec les réglages enregistrés."
      action={
        <Button className="filter-submit" disabled={sending} onClick={() => void send()}>
          {sending ? 'Envoi…' : 'Envoyer un essai'}
        </Button>
      }
    >
      {result && (
        <Alert severity={result.ok ? 'success' : 'error'} className="inline-alert">
          {result.text}
        </Alert>
      )}
    </Panel>
  );
}

export function SettingsPage() {
  const user = useOutletContext<SessionUser>();
  return user.isPlatformOwner ? <Settings /> : <Navigate to="/dashboard" replace />;
}

function Settings() {
  const settings = useLoad('settings', settingsApi.get);
  const [saved, setSaved] = useState<SettingsData | null>(null);
  const [notice, setNotice] = useState('');

  return (
    <Stack className="sites-page" spacing={2.25}>
      <PageHeading
        kicker="APPLICATION"
        title="Paramètres généraux"
        subtitle="Ces réglages s’appliquent à toutes les organisations, en quelques secondes et sans redémarrage."
      />
      <LoadState state={settings} label="Chargement des paramètres">
        {(loaded) => {
          const { data, secretsAvailable } = saved ?? loaded;
          const groups = [...new Set(data.map((setting) => setting.group))];
          return (
            <Stack spacing={2.25}>
              {!secretsAvailable && (
                <Alert severity="warning">
                  Les mots de passe et jetons ne peuvent pas être modifiés ici : ajoutez d’abord
                  SETTINGS_SECRET à la configuration du serveur.
                </Alert>
              )}
              {groups.map((group, index) => (
                <Stack key={group} spacing={2.25}>
                  <SettingsGroup
                    title={group}
                    settings={data.filter((setting) => setting.group === group)}
                    secretsAvailable={secretsAvailable}
                    onSaved={(next, message) => {
                      setSaved(next);
                      setNotice(message);
                    }}
                  />
                  {index === 0 && <TestMail />}
                </Stack>
              ))}
            </Stack>
          );
        }}
      </LoadState>
      <Snackbar
        open={Boolean(notice)}
        autoHideDuration={4500}
        onClose={() => setNotice('')}
        message={notice}
      />
    </Stack>
  );
}
