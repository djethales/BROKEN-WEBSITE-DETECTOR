import { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import { rulesApi, type RuleImportReport } from '../api';
import { errorMessage, plural } from '../ui';

const maxFileBytes = 5 * 1024 * 1024;

function summary(report: RuleImportReport): string {
  const { created, updated, dryRun, total } = report;
  if (created + updated === 0) {
    return dryRun ? 'Aucune règle à importer.' : 'Aucune règle n’a été importée.';
  }
  return dryRun
    ? `${created} à créer et ${updated} à mettre à jour, sur ${plural(total, 'ligne')}.`
    : `${plural(created, 'règle créée', 'règles créées')}, ${plural(updated, 'mise à jour', 'mises à jour')}.`;
}

function ReportView({ report }: { report: RuleImportReport }) {
  return (
    <>
      <Alert severity={report.created + report.updated > 0 ? 'success' : 'warning'}>
        {summary(report)}
      </Alert>
      {report.dryRun && report.acceptedRows.length > 0 && (
        <Box className="import-list" role="region" aria-label="Règles à importer" tabIndex={0}>
          {report.acceptedRows.map((row) => (
            <Box className="import-row" key={row.line}>
              <small>Ligne {row.line}</small>
              <span>
                {row.action === 'CREATE' ? 'Nouvelle' : 'Mise à jour'} · {row.description}
              </span>
              <code>{row.ruleId}</code>
            </Box>
          ))}
        </Box>
      )}
      {report.rejectedRows.length > 0 && (
        <>
          <Typography className="dialog-description">
            {plural(report.rejectedRows.length, 'ligne')}{' '}
            {report.dryRun ? 'à ignorer' : 'non importées'} :
          </Typography>
          <Box className="import-list" role="region" aria-label="Lignes ignorées" tabIndex={0}>
            {report.rejectedRows.map((row) => (
              <Box className="import-row is-rejected" key={row.line}>
                <small>Ligne {row.line}</small>
                <span>{row.reason}</span>
                <code>{row.value || '(vide)'}</code>
              </Box>
            ))}
          </Box>
        </>
      )}
    </>
  );
}

export function ImportRulesDialog({
  onImported,
  onClose,
}: {
  onImported: () => void;
  onClose: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [updateExisting, setUpdateExisting] = useState(false);
  /** Vérification, puis résultat de l'import. Toujours lié au fichier et aux choix affichés. */
  const [report, setReport] = useState<RuleImportReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const done = report !== null && !report.dryRun;
  const importable = report !== null && report.created + report.updated > 0;

  async function send(dryRun: boolean, choice: { sheet?: string; updateExisting: boolean }) {
    if (!file) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await rulesApi.importFile(file, { ...choice, dryRun });
      setReport(result);
      if (!dryRun) {
        onImported();
      }
    } catch (sendError: unknown) {
      setError(errorMessage(sendError));
    } finally {
      setBusy(false);
    }
  }

  function chooseFile(next: File | undefined) {
    if (!next) {
      return;
    }
    setReport(null);
    const tooLarge = next.size > maxFileBytes;
    setFile(tooLarge ? null : next);
    setError(tooLarge ? 'Le fichier dépasse 5 Mo.' : '');
  }

  const sheet = report?.sheet ?? undefined;

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{done ? 'Import terminé' : 'Importer des règles'}</DialogTitle>
      <DialogContent className="site-form">
        {error && <Alert severity="error">{error}</Alert>}
        {!done && (
          <>
            <Typography component="div" className="dialog-description">
              Formats CSV, XLS et XLSX, 5 Mo et 500 règles maximum. La première ligne doit contenir
              les titres du <a href="/api/v1/rules/import/template">modèle à télécharger</a>.
            </Typography>
            <Button
              component="label"
              className="import-file"
              startIcon={<UploadFileRoundedIcon />}
              disabled={busy}
            >
              {file ? file.name : 'Choisir un fichier'}
              <input
                type="file"
                className="visually-hidden"
                accept=".csv,.txt,.tsv,.xls,.xlsx"
                disabled={busy}
                onChange={(event) => {
                  chooseFile(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
            </Button>
            {report && report.sheets.length > 1 && (
              <TextField
                select
                fullWidth
                label="Feuille Excel"
                value={report.sheet ?? ''}
                disabled={busy}
                onChange={(event) =>
                  void send(true, { sheet: event.target.value, updateExisting })
                }
              >
                {report.sheets.map((name) => (
                  <MenuItem key={name} value={name}>
                    {name}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <FormControlLabel
              control={
                <Switch
                  checked={updateExisting}
                  disabled={busy}
                  onChange={(event) => {
                    setUpdateExisting(event.target.checked);
                    setReport(null);
                  }}
                />
              }
              label="Mettre à jour les règles qui existent déjà"
            />
            <Typography className="dialog-description">
              Une règle qui reprend l’identifiant d’une règle par défaut la remplace, ou la désactive
              si elle est inactive.
            </Typography>
          </>
        )}
        {report && <ReportView report={report} />}
      </DialogContent>
      <DialogActions className="dialog-actions">
        {!done && (
          <Button className="cancel-action" disabled={busy} onClick={onClose}>
            Annuler
          </Button>
        )}
        <Button
          className="primary-action"
          disabled={busy || !file || (!done && report !== null && !importable)}
          onClick={() =>
            done ? onClose() : void send(report === null, { sheet, updateExisting })
          }
        >
          {busy ? 'Envoi…' : done ? 'Fermer' : report ? 'Importer' : 'Vérifier le fichier'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
