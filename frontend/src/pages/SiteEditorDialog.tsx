import { useRef, useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { Link } from 'react-router-dom';
import { sitesApi, type Site, type SiteInput } from '../api';
import { errorMessage, LoadState, useLoad } from '../ui';

interface PageRow {
  key: number;
  url: string;
  label: string;
}

const pageInput = (row: PageRow) => ({
  url: row.url.trim(),
  ...(row.label.trim() ? { label: row.label.trim() } : {}),
});

/** Pages déjà enregistrées, en plus de l'adresse principale. */
function ExistingPages({ siteId, onLeave }: { siteId: string; onLeave: () => void }) {
  const site = useLoad(siteId, () => sitesApi.get(siteId));
  return (
    <LoadState state={site} label="Chargement des pages">
      {(data) => {
        const pages = data.urls.filter((page) => !page.isPrimary);
        return (
          <>
            {pages.length > 0 && (
              <ul className="existing-pages">
                {pages.map((page) => (
                  <li key={page.id}>
                    {page.label && <strong>{page.label} · </strong>}
                    {page.url}
                    {!page.monitoringEnabled && ' (désactivée)'}
                  </li>
                ))}
              </ul>
            )}
            <Typography className="dialog-description">
              {pages.length === 0 && 'Aucune autre page pour le moment. '}
              Pour désactiver ou réactiver une page, ouvrez{' '}
              <Link to={`/sites/${siteId}`} onClick={onLeave}>
                la fiche du site
              </Link>
              .
            </Typography>
          </>
        );
      }}
    </LoadState>
  );
}

export function SiteEditorDialog({
  site,
  onClose,
  onSaved,
}: {
  site: Site | null;
  onClose: () => void;
  /** Appelé aussi à la fermeture si une partie seulement a été enregistrée. */
  onSaved: (notice: string) => void;
}) {
  const [name, setName] = useState(site?.name ?? '');
  const [url, setUrl] = useState(site?.url ?? '');
  const [clientName, setClientName] = useState(site?.clientName ?? '');
  const [criticality, setCriticality] = useState(String(site?.criticality ?? 0));
  const [monitoringEnabled, setMonitoringEnabled] = useState(site?.monitoringEnabled ?? true);
  const [rows, setRows] = useState<PageRow[]>([]);
  const nextKey = useRef(0);
  const [savedParts, setSavedParts] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  function changeRow(key: number, change: Partial<PageRow>) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));
  }

  function close() {
    if (savedParts > 0) {
      onSaved('Une partie des modifications a été enregistrée.');
    } else {
      onClose();
    }
  }

  async function save(input: SiteInput) {
    const pages = rows.filter((row) => row.url.trim());
    setSaving(true);
    setError('');
    try {
      if (!site) {
        await sitesApi.create({
          ...input,
          ...(pages.length > 0 ? { urls: pages.map(pageInput) } : {}),
        });
        onSaved('Le site a été ajouté à la surveillance.');
        return;
      }
      await sitesApi.update(site.id, input);
      for (const row of pages) {
        try {
          await sitesApi.addPage(site.id, pageInput(row));
        } catch (pageError: unknown) {
          // Le reste est enregistré : seules les pages restantes seront renvoyées.
          setSavedParts((count) => count + 1);
          setError(
            `Page ${row.url.trim()} non ajoutée : ${errorMessage(pageError)} Les modifications précédentes sont enregistrées.`,
          );
          setSaving(false);
          return;
        }
        setRows((current) => current.filter((item) => item.key !== row.key));
      }
      onSaved('Les modifications du site ont été enregistrées.');
    } catch (saveError: unknown) {
      setError(errorMessage(saveError));
      setSaving(false);
    }
  }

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
    void save(input);
  }

  return (
    <Dialog open onClose={saving ? undefined : close} fullWidth maxWidth="sm">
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
          <Box component="section" className="site-pages" aria-label="Autres pages du site">
            <Typography component="h3" className="site-pages-title">
              Autres pages à surveiller (facultatif)
            </Typography>
            {site && <ExistingPages key={savedParts} siteId={site.id} onLeave={close} />}
            {rows.map((row, index) => (
              <Box className="site-page-row" key={row.key}>
                <TextField
                  autoFocus
                  fullWidth
                  size="small"
                  type="url"
                  label={`Adresse de la page ${index + 1}`}
                  placeholder="https://exemple.fr/contact"
                  value={row.url}
                  required={Boolean(row.label.trim())}
                  onChange={(event) => changeRow(row.key, { url: event.target.value })}
                  slotProps={{ htmlInput: { maxLength: 2048 } }}
                />
                <TextField
                  fullWidth
                  size="small"
                  label={`Nom de la page ${index + 1}`}
                  placeholder="Facultatif"
                  value={row.label}
                  onChange={(event) => changeRow(row.key, { label: event.target.value })}
                  slotProps={{ htmlInput: { maxLength: 120 } }}
                />
                <IconButton
                  size="small"
                  aria-label={`Retirer la page ${index + 1}`}
                  title="Retirer"
                  disabled={saving}
                  onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))}
                >
                  <DeleteOutlineRoundedIcon fontSize="small" />
                </IconButton>
              </Box>
            ))}
            <Button
              className="filter-submit"
              startIcon={<AddRoundedIcon />}
              disabled={saving}
              onClick={() =>
                setRows((current) => [...current, { key: nextKey.current++, url: '', label: '' }])
              }
            >
              Ajouter une page
            </Button>
            <Typography className="dialog-description">
              Chaque page doit avoir le même domaine que l’adresse principale (www compris).
            </Typography>
          </Box>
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
          <Button onClick={close} disabled={saving} className="cancel-action">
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
