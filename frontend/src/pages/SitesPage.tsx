import { useEffect, useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  IconButton,
  InputAdornment,
  InputLabel,
  MenuItem,
  Select,
  Snackbar,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import LanguageRoundedIcon from '@mui/icons-material/LanguageRounded';
import PauseCircleOutlineRoundedIcon from '@mui/icons-material/PauseCircleOutlineRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import VisibilityRoundedIcon from '@mui/icons-material/VisibilityRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import { Link, useOutletContext, useSearchParams } from 'react-router-dom';
import {
  sitesApi,
  type PageResult,
  type SessionUser,
  type Site,
  type SiteState,
} from '../api';
import { StatusPill } from '../StatusPill';
import { LaunchRunDialog, RunTracker, type LaunchedRun } from '../runs';
import { ClearSitesDialog, DeleteSiteDialog } from '../deletion';
import { plural } from '../ui';
import { ImportSitesDialog } from './ImportSitesDialog';
import { SiteEditorDialog } from './SiteEditorDialog';
import { canAdminister, formatDateTime, siteStateLabel } from '../presentation';

const pageSize = 10;
/** Limite de l'API pour un contrôle groupé. */
const maxBatchSites = 100;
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

export function SitesPage() {
  const user = useOutletContext<SessionUser>();
  const canWrite = user.role !== 'VIEWER';
  const canDelete = canAdminister(user.role);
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
  const [deactivateTarget, setDeactivateTarget] = useState<Site | null>(null);
  const [deactivateError, setDeactivateError] = useState('');
  const [deactivating, setDeactivating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Site | null>(null);
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState('');
  const [importing, setImporting] = useState(false);
  // La sélection est gardée d'une page de la liste à l'autre.
  const [selection, setSelection] = useState<ReadonlyMap<string, string>>(new Map());
  const [confirmingRun, setConfirmingRun] = useState(false);
  const [launched, setLaunched] = useState<LaunchedRun | null>(null);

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

  async function deactivateSite() {
    if (!deactivateTarget) {
      return;
    }
    setDeactivating(true);
    setDeactivateError('');
    try {
      await sitesApi.deactivate(deactivateTarget.id);
      select([deactivateTarget], false);
      setNotice('La surveillance du site a été désactivée. Son historique est conservé.');
      setDeactivateTarget(null);
      setRefreshKey((key) => key + 1);
    } catch (deactivationError: unknown) {
      setDeactivateError(messageFrom(deactivationError));
    } finally {
      setDeactivating(false);
    }
  }

  function select(sites: Site[], selected: boolean) {
    setSelection((current) => {
      const next = new Map(current);
      for (const site of sites) {
        if (!selected) {
          next.delete(site.id);
        } else if (next.size < maxBatchSites) {
          next.set(site.id, site.name);
        }
      }
      return next;
    });
  }

  const selectable = result?.data.filter((site) => site.monitoringEnabled) ?? [];
  const selectedOnPage = selectable.filter((site) => selection.has(site.id)).length;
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
                setEditorSite(null);
              }}
            >
              Ajouter un site
            </Button>
          </Box>
        )}
      </Box>

      {launched && (
        <RunTracker
          key={launched.run.id}
          launched={launched}
          onFinished={() => setRefreshKey((key) => key + 1)}
          onClose={() => setLaunched(null)}
        />
      )}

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
          {canDelete && selection.size === 0 && total > 0 && (
            <Button
              className="filter-submit"
              startIcon={<DeleteOutlineRoundedIcon />}
              onClick={() => setClearing(true)}
            >
              Vider la liste
            </Button>
          )}
          {canWrite && selection.size > 0 && (
            <Box className="selection-bar">
              <Typography variant="caption">
                {plural(selection.size, 'site sélectionné', 'sites sélectionnés')}
                {selection.size >= maxBatchSites && ' (maximum)'}
              </Typography>
              <Button className="filter-submit" onClick={() => setSelection(new Map())}>
                Effacer
              </Button>
              <Button
                className="primary-action"
                startIcon={<PlayArrowRoundedIcon />}
                onClick={() => setConfirmingRun(true)}
              >
                Contrôler
              </Button>
            </Box>
          )}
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
            {canWrite && selectable.length > 0 && (
              <Box component="label" className="select-page">
                <Checkbox
                  size="small"
                  checked={selectedOnPage === selectable.length}
                  indeterminate={selectedOnPage > 0 && selectedOnPage < selectable.length}
                  onChange={(event) => select(selectable, event.target.checked)}
                />
                Sélectionner les sites actifs de cette page
              </Box>
            )}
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
                    {canWrite && (
                      <Checkbox
                        size="small"
                        className="site-checkbox"
                        checked={selection.has(site.id)}
                        disabled={
                          !selection.has(site.id) &&
                          (!site.monitoringEnabled || selection.size >= maxBatchSites)
                        }
                        onChange={(event) => select([site], event.target.checked)}
                        slotProps={{ input: { 'aria-label': `Sélectionner ${site.name}` } }}
                      />
                    )}
                    <Box className="site-avatar">
                      <LanguageRoundedIcon fontSize="small" />
                    </Box>
                    <Box className="site-name-copy">
                      <Typography
                        component={Link}
                        to={`/sites/${site.id}`}
                        className="site-link"
                        variant="body2"
                        fontWeight={750}
                        noWrap
                      >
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
                        component={Link}
                        to={`/sites/${site.id}`}
                        aria-label={`Ouvrir la fiche de ${site.name}`}
                        title="Ouvrir la fiche"
                      >
                        <VisibilityRoundedIcon fontSize="small" />
                      </IconButton>
                      <IconButton
                        size="small"
                        aria-label={`Modifier ${site.name}`}
                        title="Modifier"
                        onClick={() => {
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
                      {canDelete && (
                        <IconButton
                          size="small"
                          aria-label={`Supprimer ${site.name}`}
                          title="Supprimer définitivement"
                          onClick={() => setDeleteTarget(site)}
                        >
                          <DeleteOutlineRoundedIcon fontSize="small" />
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
          onClose={() => setEditorSite(undefined)}
          onSaved={(message) => {
            setNotice(message);
            setEditorSite(undefined);
            setRefreshKey((key) => key + 1);
          }}
        />
      )}

      {confirmingRun && (
        <LaunchRunDialog
          sites={[...selection].map(([id, name]) => ({ id, name }))}
          onLaunched={(next) => {
            setLaunched(next);
            if (!next.alreadyInProgress) {
              setSelection(new Map());
            }
          }}
          onClose={() => setConfirmingRun(false)}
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

      {deleteTarget && (
        <DeleteSiteDialog
          site={deleteTarget}
          onDone={(message) => {
            select([deleteTarget], false);
            setNotice(message);
            if (result?.data.length === 1 && page > 0) {
              setPage(page - 1);
            } else {
              setRefreshKey((key) => key + 1);
            }
          }}
          onClose={() => setDeleteTarget(null)}
        />
      )}
      {clearing && (
        <ClearSitesDialog
          onDone={(message) => {
            setSelection(new Map());
            setNotice(message);
            setPage(0);
            setRefreshKey((key) => key + 1);
          }}
          onClose={() => setClearing(false)}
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
