import { useEffect, useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  IconButton,
  InputAdornment,
  InputLabel,
  MenuItem,
  Select,
  Snackbar,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import LanguageRoundedIcon from '@mui/icons-material/LanguageRounded';
import PauseCircleOutlineRoundedIcon from '@mui/icons-material/PauseCircleOutlineRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import {
  sitesApi,
  type PageResult,
  type SessionUser,
  type Site,
  type SiteInput,
  type SiteState,
} from '../api';
import { StatusPill } from '../StatusPill';
import { ImportSitesDialog } from './ImportSitesDialog';
import { formatDateTime, siteStateLabel } from '../presentation';

const pageSize = 10;
const siteStates: SiteState[] = [
  'HEALTHY',
  'BROKEN',
  'DOUBTFUL',
  'BLOCKED',
  'MAINTENANCE',
  'UNKNOWN',
];

function messageFrom(error: unknown): string {
  return error instanceof Error ? error.message : 'La liste des sites est indisponible.';
}

function SiteEditorDialog({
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

export function SitesPage() {
  const user = useOutletContext<SessionUser>();
  const canWrite = user.role !== 'VIEWER';
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get('q') ?? '';
  const [searchInput, setSearchInput] = useState(query);
  const [stateFilter, setStateFilter] = useState<SiteState | ''>('');
  const [monitoringFilter, setMonitoringFilter] = useState('');
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<PageResult<Site> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [editorSite, setEditorSite] = useState<Site | null | undefined>(undefined);
  const [dialogError, setDialogError] = useState('');
  const [saving, setSaving] = useState(false);
  const [deactivateTarget, setDeactivateTarget] = useState<Site | null>(null);
  const [deactivateError, setDeactivateError] = useState('');
  const [deactivating, setDeactivating] = useState(false);
  const [notice, setNotice] = useState('');
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    setSearchInput(query);
    setPage(0);
  }, [query]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setResult(null);
    void sitesApi
      .list({
        page: page + 1,
        pageSize,
        ...(query ? { q: query } : {}),
        ...(stateFilter ? { state: stateFilter } : {}),
        ...(monitoringFilter ? { monitoringEnabled: monitoringFilter } : {}),
      })
      .then((response) => {
        if (active) {
          setResult(response);
        }
      })
      .catch((requestError: unknown) => {
        if (active) {
          setError(messageFrom(requestError));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [query, stateFilter, monitoringFilter, page, refreshKey]);

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = new URLSearchParams(searchParams);
    const value = searchInput.trim();
    if (value) {
      next.set('q', value);
    } else {
      next.delete('q');
    }
    setPage(0);
    setSearchParams(next);
  }

  async function saveSite(input: SiteInput) {
    setSaving(true);
    setDialogError('');
    try {
      if (editorSite) {
        await sitesApi.update(editorSite.id, input);
        setNotice('Les modifications du site ont été enregistrées.');
      } else {
        await sitesApi.create(input);
        setNotice('Le site a été ajouté à la surveillance.');
      }
      setEditorSite(undefined);
      setRefreshKey((key) => key + 1);
    } catch (saveError: unknown) {
      setDialogError(messageFrom(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function deactivateSite() {
    if (!deactivateTarget) {
      return;
    }
    setDeactivating(true);
    setDeactivateError('');
    try {
      await sitesApi.deactivate(deactivateTarget.id);
      setNotice('La surveillance du site a été désactivée. Son historique est conservé.');
      setDeactivateTarget(null);
      setRefreshKey((key) => key + 1);
    } catch (deactivationError: unknown) {
      setDeactivateError(messageFrom(deactivationError));
    } finally {
      setDeactivating(false);
    }
  }

  const total = result?.pagination.total ?? 0;
  const totalPages = result?.pagination.totalPages ?? 0;
  const hasFilters = Boolean(query || stateFilter || monitoringFilter);

  return (
    <Stack className="sites-page" spacing={2.25}>
      <Box className="page-heading">
        <Box>
          <Typography className="page-kicker">SURVEILLANCE</Typography>
          <Typography component="h1" className="page-title">
            Sites surveillés
          </Typography>
          <Typography className="page-subtitle">
            Consultez et gérez les sites de votre organisation.
          </Typography>
        </Box>
        {canWrite && (
          <Box className="page-heading-actions">
            <Button
              className="filter-submit import-action"
              startIcon={<UploadFileRoundedIcon />}
              onClick={() => setImporting(true)}
            >
              Importer des sites
            </Button>
            <Button
              className="primary-action"
              startIcon={<AddRoundedIcon />}
              onClick={() => {
                setDialogError('');
                setEditorSite(null);
              }}
            >
              Ajouter un site
            </Button>
          </Box>
        )}
      </Box>

      <Box className="sites-toolbar panel-card">
        <Box component="form" className="site-search" role="search" onSubmit={submitSearch}>
          <TextField
            size="small"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Nom, URL ou client"
            aria-label="Rechercher un site"
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchRoundedIcon fontSize="small" />
                </InputAdornment>
              ),
            }}
          />
          <Button type="submit" className="filter-submit">
            Rechercher
          </Button>
        </Box>
        <Box className="site-filters">
          <FormControl size="small" className="filter-select">
            <InputLabel id="site-state-label">État</InputLabel>
            <Select
              labelId="site-state-label"
              value={stateFilter}
              label="État"
              onChange={(event) => {
                setPage(0);
                setStateFilter(event.target.value as SiteState | '');
              }}
            >
              <MenuItem value="">Tous les états</MenuItem>
              {siteStates.map((state) => (
                <MenuItem key={state} value={state}>
                  {siteStateLabel(state)}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          <FormControl size="small" className="filter-select">
            <InputLabel id="site-monitoring-label">Surveillance</InputLabel>
            <Select
              labelId="site-monitoring-label"
              value={monitoringFilter}
              label="Surveillance"
              onChange={(event) => {
                setPage(0);
                setMonitoringFilter(event.target.value);
              }}
            >
              <MenuItem value="">Tous</MenuItem>
              <MenuItem value="true">Active</MenuItem>
              <MenuItem value="false">Désactivée</MenuItem>
            </Select>
          </FormControl>
        </Box>
      </Box>

      {error && result && <Alert severity="error">{error}</Alert>}

      <Box className="panel-card sites-list-panel">
        <Box className="sites-list-heading">
          <Box>
            <Typography component="h2" className="panel-title">
              Tous les sites
            </Typography>
            <Typography className="panel-subtitle">
              {loading ? 'Actualisation de la liste…' : `${total.toLocaleString('fr-FR')} site${total === 1 ? '' : 's'}`}
            </Typography>
          </Box>
          {loading && <CircularProgress size={20} aria-label="Chargement des sites" />}
        </Box>

        {loading && !result ? (
          <Box className="sites-loading">
            <CircularProgress aria-label="Chargement des sites" />
          </Box>
        ) : error && !result ? (
          <Box className="empty-state sites-empty">
            <Alert severity="error">{error}</Alert>
            <Button
              className="filter-submit"
              onClick={() => setRefreshKey((key) => key + 1)}
            >
              Réessayer
            </Button>
          </Box>
        ) : result && result.data.length > 0 ? (
          <>
            <Box className={`site-table${canWrite ? '' : ' is-read-only'}`}>
              <Box className="site-table-head" aria-hidden="true">
                <span>Site</span>
                <span>État</span>
                <span>Surveillance</span>
                <span>Dernier contrôle</span>
                <span>Criticité</span>
                {canWrite && <span>Actions</span>}
              </Box>
              {result.data.map((site) => (
                <Box component="article" className="site-row" key={site.id}>
                  <Box className="site-cell site-main-cell">
                    <span className="site-cell-label">Site</span>
                    <Box className="site-avatar">
                      <LanguageRoundedIcon fontSize="small" />
                    </Box>
                    <Box className="site-name-copy">
                      <Typography variant="body2" fontWeight={750} noWrap>
                        {site.name}
                      </Typography>
                      <Typography className="site-url" variant="caption" noWrap>
                        {site.url}
                      </Typography>
                      {site.clientName && (
                        <Typography variant="caption" color="text.secondary" noWrap>
                          {site.clientName}
                        </Typography>
                      )}
                    </Box>
                  </Box>
                  <Box className="site-cell">
                    <span className="site-cell-label">État</span>
                    <StatusPill status={site.currentState} />
                  </Box>
                  <Box className="site-cell">
                    <span className="site-cell-label">Surveillance</span>
                    <span className={`monitoring-tag${site.monitoringEnabled ? ' is-on' : ''}`}>
                      <span className="status-indicator" />
                      {site.monitoringEnabled ? 'Active' : 'Désactivée'}
                    </span>
                  </Box>
                  <Box className="site-cell">
                    <span className="site-cell-label">Dernier contrôle</span>
                    <Typography variant="caption">{formatDateTime(site.lastCheckedAt)}</Typography>
                  </Box>
                  <Box className="site-cell">
                    <span className="site-cell-label">Criticité</span>
                    <Typography variant="body2">{site.criticality} / 10</Typography>
                  </Box>
                  {canWrite && (
                    <Box className="site-cell site-actions">
                      <span className="site-cell-label">Actions</span>
                      <IconButton
                        size="small"
                        aria-label={`Modifier ${site.name}`}
                        title="Modifier"
                        onClick={() => {
                          setDialogError('');
                          setEditorSite(site);
                        }}
                      >
                        <EditRoundedIcon fontSize="small" />
                      </IconButton>
                      {site.monitoringEnabled && (
                        <IconButton
                          size="small"
                          aria-label={`Désactiver la surveillance de ${site.name}`}
                          title="Désactiver la surveillance"
                          onClick={() => {
                            setDeactivateError('');
                            setDeactivateTarget(site);
                          }}
                        >
                          <PauseCircleOutlineRoundedIcon fontSize="small" />
                        </IconButton>
                      )}
                    </Box>
                  )}
                </Box>
              ))}
            </Box>
            <Box className="pagination-bar">
              <Typography variant="caption">
                Page {page + 1} sur {Math.max(totalPages, 1)}
              </Typography>
              <Box className="pagination-actions">
                <Button
                  className="filter-submit"
                  disabled={page === 0 || loading}
                  onClick={() => setPage((current) => Math.max(0, current - 1))}
                >
                  Précédent
                </Button>
                <Button
                  className="filter-submit"
                  disabled={page + 1 >= totalPages || loading}
                  onClick={() => setPage((current) => current + 1)}
                >
                  Suivant
                </Button>
              </Box>
            </Box>
          </>
        ) : (
          <Box className="empty-state sites-empty">
            <Box className="empty-state-icon">
              <LanguageRoundedIcon />
            </Box>
            <Typography component="h3" className="empty-state-title">
              {hasFilters ? 'Aucun site ne correspond aux filtres' : 'Aucun site suivi'}
            </Typography>
            <Typography className="empty-state-copy">
              {hasFilters
                ? 'Modifiez la recherche ou les filtres pour afficher des sites.'
                : 'Ajoutez un site, ou importez-en plusieurs, pour commencer à suivre leur état.'}
            </Typography>
            {hasFilters ? (
              <Button
                className="filter-submit"
                onClick={() => {
                  setStateFilter('');
                  setMonitoringFilter('');
                  setSearchInput('');
                  setSearchParams({});
                }}
              >
                Effacer les filtres
              </Button>
            ) : canWrite && total === 0 ? (
              <Button
                className="primary-action"
                startIcon={<AddRoundedIcon />}
                onClick={() => {
                  setDialogError('');
                  setEditorSite(null);
                }}
              >
                Ajouter un site
              </Button>
            ) : null}
          </Box>
        )}
      </Box>

      {editorSite !== undefined && (
        <SiteEditorDialog
          site={editorSite}
          saving={saving}
          error={dialogError}
          onClose={() => {
            if (!saving) {
              setEditorSite(undefined);
            }
          }}
          onSave={(input) => void saveSite(input)}
        />
      )}

      {importing && (
        <ImportSitesDialog
          onClose={() => setImporting(false)}
          onImported={() => {
            setPage(0);
            setRefreshKey((key) => key + 1);
          }}
        />
      )}

      <Dialog
        open={Boolean(deactivateTarget)}
        onClose={deactivating ? undefined : () => setDeactivateTarget(null)}
      >
        <DialogTitle>Désactiver la surveillance ?</DialogTitle>
        <DialogContent>
          <Stack spacing={1.5}>
            <Typography>
              Le site « {deactivateTarget?.name} » ne recevra plus de nouveaux contrôles.
              Son historique sera conservé.
            </Typography>
            {deactivateError && <Alert severity="error">{deactivateError}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions className="dialog-actions">
          <Button
            className="cancel-action"
            disabled={deactivating}
            onClick={() => setDeactivateTarget(null)}
          >
            Annuler
          </Button>
          <Button
            variant="contained"
            color="error"
            disabled={deactivating}
            onClick={() => void deactivateSite()}
          >
            {deactivating ? 'Désactivation…' : 'Désactiver'}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={Boolean(notice)}
        autoHideDuration={4500}
        onClose={() => setNotice('')}
        message={notice}
      />
    </Stack>
  );
}
