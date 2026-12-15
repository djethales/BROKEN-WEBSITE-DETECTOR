import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, LinearProgress, Typography } from '@mui/material';
import { Link } from 'react-router-dom';
import { ApiError, runsApi, type ManualRun } from './api';
import { formatDateTime } from './presentation';
import { StatusPill } from './StatusPill';
import { ConfirmDialog, plural } from './ui';

export const RUN_POLL_MS = 3000;

export function isActiveRun(run: ManualRun): boolean {
  return run.status === 'QUEUED' || run.status === 'RUNNING';
}

/** Clé propre à une demande : un nouvel envoi après une coupure ne la double pas. */
function newRequestKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function RunCard({ run }: { run: ManualRun }) {
  const finishedPages = run.completedPages + run.failedPages;
  const progress =
    run.totalPages > 0 ? Math.min(100, Math.round((finishedPages / run.totalPages) * 100)) : null;

  return (
    <Box className="run-row">
      <Box className="run-row-top">
        <Box>
          <Typography className="run-title">
            {run.kind === 'BATCH'
              ? `Contrôle groupé · ${plural(run.totalSites, 'site')}`
              : 'Contrôle de site'}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Demandé le {formatDateTime(run.createdAt)}
            {run.finishedAt && ` · terminé le ${formatDateTime(run.finishedAt)}`}
          </Typography>
        </Box>
        <StatusPill status={run.status} />
      </Box>
      {progress !== null && (
        <>
          <Typography className="run-progress-copy">
            {finishedPages} / {plural(run.totalPages, 'page traitée', 'pages traitées')}
            {run.failedPages > 0 && ` · ${plural(run.failedPages, 'échec')}`}
          </Typography>
          <LinearProgress
            className="run-progress"
            variant="determinate"
            value={progress}
            aria-label={`Progression du contrôle : ${progress} %`}
          />
        </>
      )}
      {run.failedPages > 0 && !isActiveRun(run) && (
        <Typography className="run-error">
          {plural(run.failedPages, 'page n’a pas pu être contrôlée', 'pages n’ont pas pu être contrôlées')}
          {' '}pour une raison technique.
        </Typography>
      )}
      {run.error && <Typography className="run-error">{run.error}</Typography>}
    </Box>
  );
}

export interface LaunchedRun {
  run: ManualRun;
  alreadyInProgress: boolean;
}

/** Suit une exécution jusqu'à sa fin, sans bloquer le reste de la page. */
export function RunTracker({
  launched,
  onFinished,
  onClose,
}: {
  launched: LaunchedRun;
  onFinished: () => void;
  onClose: () => void;
}) {
  const [run, setRun] = useState(launched.run);
  const [connectionLost, setConnectionLost] = useState(false);
  const finishedRef = useRef(onFinished);
  finishedRef.current = onFinished;

  useEffect(() => {
    let timer: number | undefined;
    let stopped = !isActiveRun(launched.run);
    const poll = async () => {
      try {
        const next = await runsApi.get(launched.run.id);
        if (stopped) {
          return;
        }
        setConnectionLost(false);
        setRun(next);
        if (!isActiveRun(next)) {
          stopped = true;
          finishedRef.current();
          return;
        }
      } catch {
        if (stopped) {
          return;
        }
        setConnectionLost(true);
      }
      timer = window.setTimeout(() => void poll(), RUN_POLL_MS);
    };
    if (!stopped) {
      timer = window.setTimeout(() => void poll(), RUN_POLL_MS);
    }
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [launched.run]);

  return (
    <Box component="section" className="panel-card" aria-label="Suivi du contrôle" aria-live="polite">
      <Alert severity={launched.alreadyInProgress ? 'warning' : 'info'} onClose={onClose}>
        {launched.alreadyInProgress
          ? 'Un contrôle était déjà en cours pour au moins un de ces sites : aucune nouvelle demande n’a été créée. Voici son avancement.'
          : 'Demande acceptée. Vous pouvez continuer à utiliser l’application pendant le contrôle.'}
      </Alert>
      <RunCard run={run} />
      {connectionLost && (
        <Typography className="run-error">
          Le suivi est interrompu. Nouvel essai automatique dans quelques secondes.
        </Typography>
      )}
      <Button component={Link} to="/runs" className="text-action">
        Voir toutes les exécutions
      </Button>
    </Box>
  );
}

export function LaunchRunDialog({
  sites,
  onLaunched,
  onClose,
}: {
  sites: Array<{ id: string; name: string }>;
  onLaunched: (launched: LaunchedRun) => void;
  onClose: () => void;
}) {
  const requestKey = useRef(newRequestKey());

  async function launch() {
    try {
      onLaunched(
        await runsApi.launch(
          sites.map((site) => site.id),
          requestKey.current,
        ),
      );
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        // L'API a répondu : un nouvel essai est une nouvelle demande.
        requestKey.current = newRequestKey();
      }
      throw error;
    }
  }

  return (
    <ConfirmDialog
      title={sites.length > 1 ? 'Lancer un contrôle groupé ?' : 'Lancer un contrôle ?'}
      confirmLabel="Lancer le contrôle"
      onConfirm={launch}
      onClose={onClose}
    >
      {sites.length > 1
        ? `Toutes les pages actives de ces ${sites.length} sites seront contrôlées : `
        : 'Toutes les pages actives de ce site seront contrôlées : '}
      <strong>
        {sites
          .slice(0, 5)
          .map((site) => site.name)
          .join(', ')}
        {sites.length > 5 && ` et ${plural(sites.length - 5, 'autre')}`}
      </strong>
      .
    </ConfirmDialog>
  );
}
