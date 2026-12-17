import { useEffect, useState } from 'react';
import { Box, Button, Snackbar, Stack } from '@mui/material';
import { useOutletContext } from 'react-router-dom';
import { runsApi, type ManualRun, type SessionUser } from '../api';
import { ClearHistoryDialog } from '../deletion';
import { canAdminister, statusLabel } from '../presentation';
import { isActiveRun, RUN_POLL_MS, RunCard } from '../runs';
import { EmptyState, FilterSelect, LoadState, PageHeading, PaginationBar, Panel, plural, useLoad } from '../ui';

const statuses: Array<ManualRun['status']> = ['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED'];

export function RunsPage() {
  const user = useOutletContext<SessionUser>();
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState('');
  const [status, setStatus] = useState<ManualRun['status'] | ''>('');
  const [page, setPage] = useState(1);
  const runs = useLoad(`${status}|${page}`, () => runsApi.search({ page, pageSize: 10, status }));
  const { data, loading, reload } = runs;
  const active = data?.data.some(isActiveRun) ?? false;

  useEffect(() => {
    if (!active || loading) {
      return;
    }
    const timer = window.setTimeout(reload, RUN_POLL_MS);
    return () => window.clearTimeout(timer);
  }, [active, loading, reload]);

  return (
    <Stack className="sites-page" spacing={2.25}>
      <PageHeading
        kicker="SURVEILLANCE"
        title="Exécutions"
        subtitle="Avancement des contrôles lancés à la main. La page se met à jour seule tant qu’un contrôle est en cours."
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
            reload();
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
            options={statuses.map((value) => ({ value, label: statusLabel(value) }))}
            onChange={(value) => {
              setStatus(value);
              setPage(1);
            }}
          />
        </Box>
      </Box>
      <Panel
        title="Contrôles lancés"
        subtitle={data ? plural(data.pagination.total, 'exécution') : undefined}
      >
        <LoadState state={runs} label="Chargement des exécutions">
          {(result) => (
            <>
              {result.data.length === 0 ? (
                <EmptyState title="Aucune exécution">
                  Lancez un contrôle depuis la liste des sites ou la fiche d’un site.
                </EmptyState>
              ) : (
                result.data.map((run) => <RunCard key={run.id} run={run} />)
              )}
              <PaginationBar pagination={result.pagination} disabled={loading} onChange={setPage} />
            </>
          )}
        </LoadState>
      </Panel>
    </Stack>
  );
}
