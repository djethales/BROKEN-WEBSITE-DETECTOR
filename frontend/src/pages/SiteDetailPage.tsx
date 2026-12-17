import { useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Snackbar,
  Stack,
  TextField,
} from '@mui/material';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import {
  incidentsApi,
  sitesApi,
  type CheckVerdict,
  type SessionUser,
  type SiteDetail,
  type SitePage,
} from '../api';
import { canAdminister, canWrite, formatDateTime, formatDuration, statusLabel } from '../presentation';
import { ClearHistoryDialog, DeleteSiteDialog } from '../deletion';
import { LaunchRunDialog, RunTracker, type LaunchedRun } from '../runs';
import { StatusPill } from '../StatusPill';
import {
  ConfirmDialog,
  EmptyState,
  errorMessage,
  FilterSelect,
  LoadState,
  PageHeading,
  PaginationBar,
  Panel,
  plural,
  useLoad,
} from '../ui';
import { CheckDialog } from './CheckDialog';
import { IncidentRow } from './IncidentsPage';
import { SiteEditorDialog } from './SiteEditorDialog';

const verdicts: CheckVerdict[] = ['HEALTHY', 'BROKEN', 'DOUBTFUL', 'BLOCKED'];

function AddPageDialog({
  site,
  onAdded,
  onClose,
}: {
  site: SiteDetail;
  onAdded: () => void;
  onClose: () => void;
}) {
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await sitesApi.addPage(site.id, {
        url: url.trim(),
        ...(label.trim() ? { label: label.trim() } : {}),
      });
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
        <DialogTitle>Ajouter une page</DialogTitle>
        <DialogContent className="site-form">
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            autoFocus
            required
            fullWidth
            type="url"
            label="Adresse de la page"
            placeholder={`${site.url.replace(/\/$/, '')}/contact`}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            slotProps={{ htmlInput: { maxLength: 2048 } }}
            helperText="La page doit appartenir au même site que l’adresse principale."
          />
          <TextField
            fullWidth
            label="Nom (facultatif)"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            slotProps={{ htmlInput: { maxLength: 120 } }}
          />
        </DialogContent>
        <DialogActions className="dialog-actions">
          <Button className="cancel-action" disabled={saving} onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" className="primary-action" disabled={saving || !url.trim()}>
            {saving ? 'Ajout…' : 'Ajouter la page'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

export function SiteDetailPage() {
  const { siteId = '' } = useParams();
  // Un autre site repart d'un état neuf : filtres, suivi et fenêtres ouvertes.
  return <SiteDetailView key={siteId} siteId={siteId} />;
}

function SiteDetailView({ siteId }: { siteId: string }) {
  const user = useOutletContext<SessionUser>();
  const writable = canWrite(user.role);
  const canDelete = canAdminister(user.role);
  const navigate = useNavigate();
  const [verdict, setVerdict] = useState<CheckVerdict | ''>('');
  const [checksPage, setChecksPage] = useState(1);
  const [incidentsPage, setIncidentsPage] = useState(1);
  const site = useLoad(siteId, () => sitesApi.get(siteId));
  const checks = useLoad(`${siteId}|${verdict}|${checksPage}`, () =>
    sitesApi.checks(siteId, { page: checksPage, pageSize: 10, verdict }),
  );
  const incidents = useLoad(`${siteId}|${incidentsPage}`, () =>
    incidentsApi.list({ siteId, page: incidentsPage, pageSize: 5 }),
  );
  const [dialog, setDialog] = useState<
    'run' | 'edit' | 'monitoring' | 'addPage' | 'delete' | 'history' | null
  >(null);
  const [pageTarget, setPageTarget] = useState<SitePage | null>(null);
  const [checkId, setCheckId] = useState('');
  const [launched, setLaunched] = useState<LaunchedRun | null>(null);
  const [notice, setNotice] = useState('');
  const closeDialog = () => setDialog(null);

  function refreshAll() {
    site.reload();
    checks.reload();
    incidents.reload();
  }

  return (
    <Stack className="sites-page" spacing={2.25}>
      <Link className="back-link" to="/sites">
        ← Tous les sites
      </Link>
      <LoadState state={site} label="Chargement du site">
        {(data) => {
          const activePages = data.urls.filter((page) => page.monitoringEnabled).length;
          return (
            <>
              <PageHeading
                kicker="FICHE DU SITE"
                title={data.name}
                subtitle={
                  <a href={data.url} target="_blank" rel="noreferrer noopener">
                    {data.url}
                  </a>
                }
              >
                {writable && (
                  <>
                    <Button
                      className="filter-submit"
                      onClick={() => setDialog('edit')}
                    >
                      Modifier
                    </Button>
                    <Button className="filter-submit" onClick={() => setDialog('monitoring')}>
                      {data.monitoringEnabled ? 'Désactiver' : 'Réactiver'}
                    </Button>
                    {canDelete && (
                      <Button className="filter-submit" onClick={() => setDialog('delete')}>
                        Supprimer
                      </Button>
                    )}
                    <Button
                      className="primary-action"
                      startIcon={<PlayArrowRoundedIcon />}
                      disabled={!data.monitoringEnabled}
                      onClick={() => setDialog('run')}
                    >
                      Contrôler
                    </Button>
                  </>
                )}
              </PageHeading>

              {!data.monitoringEnabled && (
                <Alert severity="warning">
                  La surveillance est désactivée : ce site ne reçoit plus de contrôles. Son
                  historique est conservé.
                </Alert>
              )}
              {launched && (
                <RunTracker
                  key={launched.run.id}
                  launched={launched}
                  onFinished={refreshAll}
                  onClose={() => setLaunched(null)}
                />
              )}

              <Panel title="État courant" action={<StatusPill status={data.currentState} />}>
                <dl className="fact-grid">
                  <div>
                    <dt>Dans cet état depuis</dt>
                    <dd>{formatDateTime(data.stateSince)}</dd>
                  </div>
                  <div>
                    <dt>Dernier contrôle</dt>
                    <dd>{formatDateTime(data.lastCheckedAt)}</dd>
                  </div>
                  <div>
                    <dt>Prochain contrôle</dt>
                    <dd>
                      {data.monitoringEnabled ? formatDateTime(data.nextCheckAt) : 'Aucun prévu'}
                    </dd>
                  </div>
                  <div>
                    <dt>Client</dt>
                    <dd>{data.clientName ?? 'Non renseigné'}</dd>
                  </div>
                  <div>
                    <dt>Criticité</dt>
                    <dd>{data.criticality} / 10</dd>
                  </div>
                  <div>
                    <dt>Alertes envoyées à</dt>
                    <dd>{data.alertEmails.join(', ') || 'Aucune adresse propre au site'}</dd>
                  </div>
                  {data.stateReason && (
                    <div>
                      <dt>Raison</dt>
                      <dd>{data.stateReason}</dd>
                    </div>
                  )}
                </dl>
              </Panel>

              <Panel
                title="Pages surveillées"
                subtitle={`${plural(activePages, 'page active', 'pages actives')} sur ${data.urls.length}`}
                action={
                  writable && (
                    <Button className="filter-submit" onClick={() => setDialog('addPage')}>
                      Ajouter une page
                    </Button>
                  )
                }
              >
                {data.urls.map((page) => (
                  <Box className="data-row" key={page.id}>
                    <Box className="row-copy">
                      <strong>
                        {page.label ?? page.url}
                        {page.isPrimary && ' (principale)'}
                      </strong>
                      <small>
                        {page.label && `${page.url} · `}
                        Dernier contrôle : {formatDateTime(page.lastCheckedAt)}
                        {page.stateReason && ` · ${page.stateReason}`}
                      </small>
                    </Box>
                    <Box className="row-actions">
                      {page.monitoringEnabled ? (
                        <StatusPill status={page.currentState} />
                      ) : (
                        <small>Désactivée</small>
                      )}
                      {writable && !page.isPrimary && (
                        <Button className="filter-submit" onClick={() => setPageTarget(page)}>
                          {page.monitoringEnabled ? 'Désactiver' : 'Réactiver'}
                        </Button>
                      )}
                    </Box>
                  </Box>
                ))}
              </Panel>

              {dialog === 'run' && (
                <LaunchRunDialog sites={[data]} onLaunched={setLaunched} onClose={closeDialog} />
              )}
              {dialog === 'edit' && (
                <SiteEditorDialog
                  site={data}
                  onClose={closeDialog}
                  onSaved={(message) => {
                    closeDialog();
                    setNotice(message);
                    site.reload();
                  }}
                />
              )}
              {dialog === 'delete' && (
                <DeleteSiteDialog
                  site={data}
                  onDone={() => navigate('/sites', { replace: true })}
                  onClose={closeDialog}
                />
              )}
              {dialog === 'history' && (
                <ClearHistoryDialog
                  site={data}
                  onDone={(message) => {
                    setNotice(message);
                    setChecksPage(1);
                    setIncidentsPage(1);
                    refreshAll();
                  }}
                  onClose={closeDialog}
                />
              )}
              {dialog === 'addPage' && (
                <AddPageDialog
                  site={data}
                  onAdded={() => {
                    setNotice('Page ajoutée.');
                    site.reload();
                  }}
                  onClose={closeDialog}
                />
              )}
              {dialog === 'monitoring' && (
                <ConfirmDialog
                  title={
                    data.monitoringEnabled
                      ? 'Désactiver la surveillance ?'
                      : 'Réactiver la surveillance ?'
                  }
                  confirmLabel={data.monitoringEnabled ? 'Désactiver' : 'Réactiver'}
                  danger={data.monitoringEnabled}
                  onConfirm={async () => {
                    if (data.monitoringEnabled) {
                      await sitesApi.deactivate(siteId);
                    } else {
                      await sitesApi.update(siteId, { monitoringEnabled: true });
                    }
                    setNotice(
                      data.monitoringEnabled ? 'Surveillance désactivée.' : 'Surveillance réactivée.',
                    );
                    site.reload();
                  }}
                  onClose={closeDialog}
                >
                  {data.monitoringEnabled
                    ? `Le site « ${data.name} » ne recevra plus de nouveaux contrôles. Son historique sera conservé.`
                    : `Le site « ${data.name} » sera de nouveau contrôlé régulièrement.`}
                </ConfirmDialog>
              )}
            </>
          );
        }}
      </LoadState>

      {site.data && (
        <>
          <Panel title="Incidents">
            <LoadState state={incidents} label="Chargement des incidents">
              {(result) => (
                <>
                  {result.data.length === 0 ? (
                    <EmptyState title="Aucun incident">
                      Aucune panne n’a été enregistrée pour ce site.
                    </EmptyState>
                  ) : (
                    result.data.map((incident) => (
                      <IncidentRow key={incident.id} incident={incident} showSite={false} />
                    ))
                  )}
                  <PaginationBar
                    pagination={result.pagination}
                    disabled={incidents.loading}
                    onChange={setIncidentsPage}
                  />
                </>
              )}
            </LoadState>
          </Panel>

          <Panel
            title="Historique des contrôles"
            subtitle={checks.data ? plural(checks.data.pagination.total, 'contrôle') : undefined}
            action={
              <Box className="selection-bar">
                {canDelete && (
                  <Button className="filter-submit" onClick={() => setDialog('history')}>
                    Effacer l’historique
                  </Button>
                )}
                <FilterSelect
                  label="Résultat"
                  allLabel="Tous les résultats"
                  value={verdict}
                  options={verdicts.map((value) => ({ value, label: statusLabel(value) }))}
                  onChange={(value) => {
                    setVerdict(value);
                    setChecksPage(1);
                  }}
                />
              </Box>
            }
          >
            <LoadState state={checks} label="Chargement des contrôles">
              {(result) => (
                <>
                  {result.data.length === 0 ? (
                    <EmptyState title="Aucun contrôle">
                      {verdict
                        ? 'Aucun contrôle ne correspond à ce filtre.'
                        : 'Ce site n’a pas encore été contrôlé.'}
                    </EmptyState>
                  ) : (
                    result.data.map((check) => (
                      <Box className="data-row" key={check.id}>
                        <Box className="row-copy">
                          <strong>{formatDateTime(check.startedAt)}</strong>
                          <small>
                            {check.siteUrl && `${check.siteUrl.label ?? check.siteUrl.url} · `}
                            {formatDuration(check.durationMs)}
                            {check.reason && ` · ${check.reason}`}
                          </small>
                        </Box>
                        <Box className="row-actions">
                          <StatusPill status={check.verdict} />
                          <Button className="filter-submit" onClick={() => setCheckId(check.id)}>
                            Détail
                          </Button>
                        </Box>
                      </Box>
                    ))
                  )}
                  <PaginationBar
                    pagination={result.pagination}
                    disabled={checks.loading}
                    onChange={setChecksPage}
                  />
                </>
              )}
            </LoadState>
          </Panel>
        </>
      )}

      {pageTarget && (
        <ConfirmDialog
          title={pageTarget.monitoringEnabled ? 'Désactiver cette page ?' : 'Réactiver cette page ?'}
          confirmLabel={pageTarget.monitoringEnabled ? 'Désactiver' : 'Réactiver'}
          danger={pageTarget.monitoringEnabled}
          onConfirm={async () => {
            await sitesApi.setPageMonitoring(siteId, pageTarget.id, !pageTarget.monitoringEnabled);
            setNotice(pageTarget.monitoringEnabled ? 'Page désactivée.' : 'Page réactivée.');
            refreshAll();
          }}
          onClose={() => setPageTarget(null)}
        >
          {pageTarget.url}
          {pageTarget.monitoringEnabled
            ? ' ne sera plus contrôlée. Son historique sera conservé.'
            : ' sera de nouveau contrôlée avec le site.'}
        </ConfirmDialog>
      )}
      {checkId && <CheckDialog checkId={checkId} onClose={() => setCheckId('')} />}
      <Snackbar
        open={Boolean(notice)}
        autoHideDuration={4500}
        onClose={() => setNotice('')}
        message={notice}
      />
    </Stack>
  );
}
