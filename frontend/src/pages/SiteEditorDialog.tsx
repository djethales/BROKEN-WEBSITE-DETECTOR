import { useEffect, useState, type FormEvent } from 'react';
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
import type { Site, SiteInput } from '../api';

export function SiteEditorDialog({
  site,
  saving,
  error,
  onClose,
  onSave,
}: {
  site: Site | null;
  saving: boolean;
  error: string;
  onClose: () => void;
  onSave: (input: SiteInput) => void;
}) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [clientName, setClientName] = useState('');
  const [criticality, setCriticality] = useState('0');
  const [monitoringEnabled, setMonitoringEnabled] = useState(true);

  useEffect(() => {
    setName(site?.name ?? '');
    setUrl(site?.url ?? '');
    setClientName(site?.clientName ?? '');
    setCriticality(String(site?.criticality ?? 0));
    setMonitoringEnabled(site?.monitoringEnabled ?? true);
  }, [site]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input: SiteInput = {
      name: name.trim(),
      url: url.trim(),
      ...(site
        ? { clientName: clientName.trim() || null }
        : clientName.trim()
          ? { clientName: clientName.trim() }
          : {}),
      criticality: Number(criticality),
      ...(site ? { monitoringEnabled } : {}),
    };
    onSave(input);
  }

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <Box component="form" onSubmit={submit}>
        <DialogTitle className="dialog-heading">
          <Typography className="page-kicker">{site ? 'MODIFICATION' : 'NOUVEAU SUIVI'}</Typography>
          <Typography component="span" className="dialog-title">
            {site ? 'Modifier le site' : 'Ajouter un site'}
          </Typography>
        </DialogTitle>
        <DialogContent className="site-form">
          <Typography className="dialog-description">
            Les informations sont enregistrées dans votre espace d’organisation.
          </Typography>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            autoFocus
            required
            fullWidth
            label="Nom du site"
            value={name}
            onChange={(event) => setName(event.target.value)}
            inputProps={{ maxLength: 120 }}
          />
          <TextField
            required
            fullWidth
            type="url"
            label="Adresse principale"
            placeholder="https://exemple.fr"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            inputProps={{ maxLength: 2048 }}
            helperText="Utilisez une adresse commençant par https:// ou http://."
          />
          <TextField
            fullWidth
            label="Client (facultatif)"
            value={clientName}
            onChange={(event) => setClientName(event.target.value)}
            inputProps={{ maxLength: 120 }}
          />
          <TextField
            fullWidth
            type="number"
            label="Criticité"
            value={criticality}
            onChange={(event) => setCriticality(event.target.value)}
            inputProps={{ min: 0, max: 10, step: 1 }}
            helperText="Valeur comprise entre 0 et 10."
          />
          {site && (
            <FormControlLabel
              control={
                <Switch
                  checked={monitoringEnabled}
                  onChange={(event) => setMonitoringEnabled(event.target.checked)}
                />
              }
              label="Surveillance active"
            />
          )}
        </DialogContent>
        <DialogActions className="dialog-actions">
          <Button onClick={onClose} disabled={saving} className="cancel-action">
            Annuler
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={saving || !name.trim() || !url.trim()}
            className="primary-action"
          >
            {saving ? 'Enregistrement…' : site ? 'Enregistrer' : 'Créer le site'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
