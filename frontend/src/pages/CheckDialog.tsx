import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material';
import { checksApi, type CheckDetail } from '../api';
import { formatDateTime, formatDuration, statusLabel } from '../presentation';
import { StatusPill } from '../StatusPill';
import { LoadState, plural, useLoad } from '../ui';

const maxEntries = 50;

function CheckContent({ check }: { check: CheckDetail }) {
  const navigation = [check.navigation ?? []].flat();
  const entries = (check.entries ?? []).flatMap((group) =>
    (group.entries ?? []).map((entry) => ({ ...entry, viewport: group.viewport })),
  );

  return (
    <>
      <StatusPill status={check.verdict} />
      <dl className="fact-grid">
        <div>
          <dt>Site</dt>
          <dd>{check.site.name}</dd>
        </div>
        {check.siteUrl && (
          <div>
            <dt>Page</dt>
            <dd>{check.siteUrl.url}</dd>
          </div>
        )}
        <div>
          <dt>Date</dt>
          <dd>{formatDateTime(check.startedAt)}</dd>
        </div>
        <div>
          <dt>Durée</dt>
          <dd>{formatDuration(check.durationMs)}</dd>
        </div>
        {check.incidentType && (
          <div>
            <dt>Type de panne</dt>
            <dd>{statusLabel(check.incidentType)}</dd>
          </div>
        )}
      </dl>
      {check.reason && <Typography sx={{ mt: 2 }}>{check.reason}</Typography>}

      {navigation.map((item, index) => (
        <Box className="data-row" key={index}>
          <Box className="row-copy">
            <strong>Chargement{item.viewport && ` (${item.viewport})`}</strong>
            <small>
              {item.documentStatus ? `Réponse HTTP ${item.documentStatus}` : 'Aucune réponse HTTP'}
              {item.finalUrl && ` · ${item.finalUrl}`}
              {item.error && ` · ${item.error}`}
            </small>
          </Box>
        </Box>
      ))}

      {check.matchedRules?.length > 0 && (
        <Box className="data-row">
          <Box className="row-copy">
            <strong>Règles appliquées</strong>
            <small>{check.matchedRules.map((rule) => `${rule.id} (${rule.count})`).join(', ')}</small>
          </Box>
        </Box>
      )}

      <Typography component="h3" className="panel-title" sx={{ mt: 2, mb: 1 }}>
        {entries.length > 0
          ? plural(entries.length, 'erreur relevée', 'erreurs relevées')
          : 'Aucune erreur relevée'}
      </Typography>
      {entries.slice(0, maxEntries).map((entry, index) => (
        <Box className="data-row" key={index}>
          <Box className="row-copy">
            <strong>{entry.text}</strong>
            <small>
              {entry.source}
              {entry.viewport && ` · ${entry.viewport}`}
              {entry.status && ` · ${entry.status}`}
              {entry.count > 1 && ` · ${entry.count} fois`}
              {entry.url && ` · ${entry.url}`}
            </small>
          </Box>
        </Box>
      ))}
      {entries.length > maxEntries && (
        <Typography variant="caption">
          Les {maxEntries} premières erreurs sont affichées.
        </Typography>
      )}
    </>
  );
}

export function CheckDialog({ checkId, onClose }: { checkId: string; onClose: () => void }) {
  const check = useLoad(checkId, () => checksApi.get(checkId));
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>Détail du contrôle</DialogTitle>
      <DialogContent>
        <LoadState state={check} label="Chargement du contrôle">
          {(data) => <CheckContent check={data} />}
        </LoadState>
      </DialogContent>
      <DialogActions className="dialog-actions">
        <Button className="cancel-action" onClick={onClose}>
          Fermer
        </Button>
      </DialogActions>
    </Dialog>
  );
}
