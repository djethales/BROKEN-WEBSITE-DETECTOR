import { useState } from 'react';
import { Alert, Box, Button, Snackbar, Stack } from '@mui/material';
import { Link, useOutletContext, useParams } from 'react-router-dom';
import { incidentsApi, type Incident, type IncidentType, type SessionUser } from '../api';
import { ClearHistoryDialog } from '../deletion';
import { canAdminister, canWrite, formatDateTime, incidentTypes, statusLabel } from '../presentation';
import { StatusPill } from '../StatusPill';
import {
  ConfirmDialog,
  EmptyState,
  FilterSelect,
  LoadState,
  PageHeading,
  PaginationBar,
  Panel,
  plural,
  useLoad,
} from '../ui';
import { CheckDialog } from './CheckDialog';

export function IncidentRow({ incident, showSite = true }: { incident: Incident; showSite?: boolean }) {
  const openPages = incident.pages.filter((page) => !page.resolvedAt).length;
  return (
    <Box className="data-row">
      <Box className="row-copy">
        <Link className="site-link" to={`/incidents/${incident.id}`}>
          {showSite ? `${incident.site.name} · ` : ''}
          {statusLabel(incident.type)}
        </Link>
        <small>
          Ouvert le {formatDateTime(incident.openedAt)}
          {incident.resolvedAt
            ? ` · résolu le ${formatDateTime(incident.resolvedAt)}`
            : openPages > 0 && ` · ${plural(openPages, 'page touchée', 'pages touchées')}`}
        </small>
      </Box>
      <StatusPill status={incident.resolvedAt ? 'RESOLVED' : 'OPEN'} />
    </Box>
  );
}

export function IncidentsPage() {
  const user = useOutletContext<SessionUser>();
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState('');
  const [status, setStatus] = useState<'open' | 'resolved' | ''>('open');
  const [type, setType] = useState<IncidentType | ''>('');
  const [page, setPage] = useState(1);
  const incidents = useLoad(`${status}|${type}|${page}`, () =>
    incidentsApi.list({ page, pageSize: 15, status, type }),
  );

  return (
    <Stack className="sites-page" spacing={2.25}>
      <PageHeading
        kicker="SURVEILLANCE"
        title="Incidents"
        subtitle="Pannes détectées sur les sites de votre organisation."
      >
        {canAdminister(user.role) && (
          <Button className="filter-submit" onClick={() => setClearing(true)}>
            Vider l’historique
          </Button>
        )}
      </PageHeading>
      {clearing && (
        <ClearHistoryDialog
          onDone={(message) => {
            setNotice(message);
            setPage(1);
            incidents.reload();
          }}
          onClose={() => setClearing(false)}
        />
      )}
      <Snackbar
        open={Boolean(notice)}
        autoHideDuration={4500}
        onClose={() => setNotice('')}
        message={notice}
      />
      <Box className="sites-toolbar panel-card">
        <Box className="site-filters">
          <FilterSelect
            label="Statut"
            allLabel="Tous les statuts"
            value={status}
            options={[
              { value: 'open', label: 'Ouverts' },
              { value: 'resolved', label: 'Résolus' },
            ]}
            onChange={(value) => {
              setStatus(value);
              setPage(1);
            }}
          />
          <FilterSelect
            label="Type"
            allLabel="Tous les types"
            value={type}
            options={incidentTypes.map((value) => ({ value, label: statusLabel(value) }))}
            onChange={(value) => {
              setType(value);
              setPage(1);
            }}
          />
        </Box>
      </Box>
      <Panel
        title="Liste des incidents"
        subtitle={incidents.data ? plural(incidents.data.pagination.total, 'incident') : undefined}
      >
        <LoadState state={incidents} label="Chargement des incidents">
          {(result) => (
            <>
              {result.data.length === 0 ? (
                <EmptyState title="Aucun incident">
                  {status === 'open' && !type
                    ? 'Aucune panne en cours.'
                    : 'Aucun incident ne correspond à ces filtres.'}
                </EmptyState>
              ) : (
                result.data.map((incident) => <IncidentRow key={incident.id} incident={incident} />)
              )}
              <PaginationBar
                pagination={result.pagination}
                disabled={incidents.loading}
                onChange={setPage}
              />
            </>
          )}
        </LoadState>
      </Panel>
    </Stack>
  );
}

export function IncidentDetailPage() {
  const { incidentId = '' } = useParams();
  const user = useOutletContext<SessionUser>();
  const incident = useLoad(incidentId, () => incidentsApi.get(incidentId));
  const [confirming, setConfirming] = useState(false);
  const [checkId, setCheckId] = useState('');
  const [notice, setNotice] = useState('');

  return (
    <Stack className="sites-page" spacing={2.25}>
      <Link className="back-link" to="/incidents">
        ← Tous les incidents
      </Link>
      <LoadState state={incident} label="Chargement de l’incident">
        {(data) => (
          <>
            <PageHeading
              kicker="INCIDENT"
              title={statusLabel(data.type)}
              subtitle={<Link to={`/sites/${data.site.id}`}>{data.site.name}</Link>}
            >
              <StatusPill status={data.resolvedAt ? 'RESOLVED' : 'OPEN'} />
              {!data.resolvedAt && canWrite(user.role) && (
                <Button className="primary-action" onClick={() => setConfirming(true)}>
                  Marquer comme résolu
                </Button>
              )}
            </PageHeading>
            {!data.resolvedAt && !canWrite(user.role) && (
              <Alert severity="info">Votre rôle permet de consulter cet incident, pas de le résoudre.</Alert>
            )}
            <Panel title="Déroulement">
              <dl className="fact-grid">
                <div>
                  <dt>Ouvert le</dt>
                  <dd>{formatDateTime(data.openedAt)}</dd>
                </div>
                <div>
                  <dt>Résolu le</dt>
                  <dd>{data.resolvedAt ? formatDateTime(data.resolvedAt) : 'Toujours ouvert'}</dd>
                </div>
              </dl>
              <Box className="data-list">
                {[
                  { label: 'Premier contrôle en échec', check: data.firstCheck },
                  ...(data.lastCheck && data.lastCheck.id !== data.firstCheck?.id
                    ? [{ label: 'Dernier contrôle lié', check: data.lastCheck }]
                    : []),
                ].map(
                  ({ label, check }) =>
                    check && (
                      <Box className="data-row" key={check.id}>
                        <Box className="row-copy">
                          <strong>{label}</strong>
                          <small>
                            {formatDateTime(check.startedAt)}
                            {check.reason && ` · ${check.reason}`}
                          </small>
                        </Box>
                        <Button className="filter-submit" onClick={() => setCheckId(check.id)}>
                          Voir le contrôle
                        </Button>
                      </Box>
                    ),
                )}
              </Box>
            </Panel>
            <Panel title="Pages touchées" subtitle={plural(data.pages.length, 'page')}>
              {data.pages.length === 0 ? (
                <EmptyState title="Aucune page enregistrée" />
              ) : (
                data.pages.map((page) => (
                  <Box className="data-row" key={page.id}>
                    <Box className="row-copy">
                      <strong>{page.siteUrl.label ?? page.siteUrl.url}</strong>
                      <small>
                        {page.siteUrl.label && `${page.siteUrl.url} · `}
                        {statusLabel(page.type)} · depuis le {formatDateTime(page.openedAt)}
                        {page.resolvedAt && ` · résolu le ${formatDateTime(page.resolvedAt)}`}
                      </small>
                    </Box>
                    <StatusPill status={page.resolvedAt ? 'RESOLVED' : 'OPEN'} />
                  </Box>
                ))
              )}
            </Panel>
            {confirming && (
              <ConfirmDialog
                title="Marquer l’incident comme résolu ?"
                confirmLabel="Marquer comme résolu"
                onConfirm={async () => {
                  try {
                    await incidentsApi.resolve(data.id);
                    setNotice('Incident résolu.');
                  } finally {
                    // Même refusée, la demande peut révéler un incident déjà clos.
                    incident.reload();
                  }
                }}
                onClose={() => setConfirming(false)}
              >
                L’incident et ses pages encore ouvertes seront clos. Si la panne est toujours
                présente, un prochain contrôle pourra ouvrir un nouvel incident.
              </ConfirmDialog>
            )}
          </>
        )}
      </LoadState>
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
