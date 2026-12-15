import { useState, type FormEvent } from 'react';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Select,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import {
  importsApi,
  type ApiPreview,
  type ApiSource,
  type FilePreview,
  type ImportReport,
} from '../api';

type Source = 'file' | 'api';
type Step = 'source' | 'mapping' | 'review' | 'done';
type AuthMode = 'none' | 'bearer' | 'header';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const SELF_PATH = '$';

const delimiterLabels: Record<string, string> = {
  ',': 'virgule',
  ';': 'point-virgule',
  '\t': 'tabulation',
  '|': 'barre verticale',
};

const stepTitles: Record<Step, string> = {
  source: 'Choisir la source',
  mapping: 'Choisir les données à utiliser',
  review: 'Vérifier avant l’import',
  done: 'Import terminé',
};

function messageFrom(error: unknown): string {
  return error instanceof Error ? error.message : 'L’import n’a pas abouti.';
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count.toLocaleString('fr-FR')} ${count > 1 ? pluralForm : singular}`;
}

function ColumnSelect({
  id,
  label,
  value,
  preview,
  emptyLabel,
  onChange,
}: {
  id: string;
  label: string;
  value: number | null;
  preview: FilePreview;
  emptyLabel?: string;
  onChange: (value: number | null) => void;
}) {
  return (
    <FormControl fullWidth required={!emptyLabel}>
      <InputLabel id={id} shrink>
        {label}
      </InputLabel>
      <Select
        labelId={id}
        label={label}
        notched
        displayEmpty
        value={value === null ? '' : String(value)}
        onChange={(event) =>
          onChange(event.target.value === '' ? null : Number(event.target.value))
        }
        renderValue={(selected) =>
          selected === ''
            ? (emptyLabel ?? 'Choisir une colonne')
            : (preview.columns.find((column) => column.index === Number(selected))?.name ?? '')
        }
      >
        {emptyLabel && <MenuItem value="">{emptyLabel}</MenuItem>}
        {preview.columns.map((column) => (
          <MenuItem key={column.index} value={String(column.index)}>
            <Box className="import-option">
              <span>{column.name}</span>
              <small>
                {column.validUrls > 0 &&
                  `${plural(column.validUrls, 'adresse valide', 'adresses valides')} · `}
                {column.samples[0] ?? 'colonne vide'}
              </small>
            </Box>
          </MenuItem>
        ))}
      </Select>
    </FormControl>
  );
}

function PathField({
  label,
  helperText,
  required,
  value,
  options,
  onChange,
}: {
  label: string;
  helperText: string;
  required?: boolean;
  value: string;
  options: Array<{ path: string; detail: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <Autocomplete
      freeSolo
      openOnFocus
      options={options.map((option) => option.path)}
      // Toutes les propositions restent visibles quand le champ contient déjà un choix.
      filterOptions={(paths, state) =>
        paths.includes(state.inputValue)
          ? paths
          : paths.filter((path) => path.toLowerCase().includes(state.inputValue.toLowerCase()))
      }
      value={value || null}
      inputValue={value}
      onInputChange={(_event, next) => {
        if (next !== value) {
          onChange(next);
        }
      }}
      renderOption={({ key, ...props }, path) => (
        <li key={key} {...props}>
          <Box className="import-option">
            <span>{path}</span>
            <small>{options.find((option) => option.path === path)?.detail}</small>
          </Box>
        </li>
      )}
      renderInput={(params) => (
        <TextField {...params} required={required} label={label} helperText={helperText} />
      )}
    />
  );
}

function ReportView({ report }: { report: ImportReport }) {
  const rejected = report.invalid + report.duplicates + report.existing;
  const accepted = report.dryRun
    ? `${plural(report.accepted, 'site')} à importer sur ${plural(report.total, 'ligne')}.`
    : `${plural(report.accepted, 'site importé', 'sites importés')}. Leur premier contrôle est planifié.`;
  const rejectedSummary = [
    report.invalid > 0 && plural(report.invalid, 'adresse invalide', 'adresses invalides'),
    report.duplicates > 0 && plural(report.duplicates, 'doublon'),
    report.existing > 0 && plural(report.existing, 'site déjà suivi', 'sites déjà suivis'),
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <>
      <Alert severity={report.accepted > 0 ? 'success' : 'warning'}>
        {report.accepted > 0 ? accepted : 'Aucun nouveau site à importer.'}
      </Alert>
      {report.dryRun && report.acceptedRows.length > 0 && (
        <Box className="import-list" role="region" aria-label="Sites à importer" tabIndex={0}>
          {report.acceptedRows.map((row) => (
            <Box className="import-row" key={row.line}>
              <small>Ligne {row.line}</small>
              <span>
                {row.name}
                {row.clientName && ` · ${row.clientName}`}
              </span>
              <code>{row.url}</code>
            </Box>
          ))}
          {report.accepted > report.acceptedRows.length && (
            <Typography variant="caption">
              et {plural(report.accepted - report.acceptedRows.length, 'autre')}…
            </Typography>
          )}
        </Box>
      )}
      {rejected > 0 && (
        <>
          <Typography className="dialog-description">
            {report.dryRun ? 'Lignes qui seront ignorées' : 'Lignes ignorées'} : {rejectedSummary}.
          </Typography>
          <Box className="import-list" role="region" aria-label="Lignes ignorées" tabIndex={0}>
            {report.rejectedRows.map((row) => (
              <Box className="import-row is-rejected" key={row.line}>
                <small>Ligne {row.line}</small>
                <span>{row.reason}</span>
                <code>{row.value || '(vide)'}</code>
              </Box>
            ))}
            {rejected > report.rejectedRows.length && (
              <Typography variant="caption">
                et {plural(rejected - report.rejectedRows.length, 'autre')}…
              </Typography>
            )}
          </Box>
        </>
      )}
    </>
  );
}

export function ImportSitesDialog({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: () => void;
}) {
  const [source, setSource] = useState<Source>('file');
  const [step, setStep] = useState<Step>('source');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState<ImportReport | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState<FilePreview | null>(null);
  const [urlColumn, setUrlColumn] = useState<number | null>(null);
  const [nameColumn, setNameColumn] = useState<number | null>(null);
  const [clientColumn, setClientColumn] = useState<number | null>(null);

  const [apiUrl, setApiUrl] = useState('');
  const [authMode, setAuthMode] = useState<AuthMode>('none');
  const [headerName, setHeaderName] = useState('X-API-Key');
  const [secret, setSecret] = useState('');
  const [apiPreview, setApiPreview] = useState<ApiPreview | null>(null);
  const [rootPath, setRootPath] = useState('');
  const [urlProperty, setUrlProperty] = useState('');
  const [nameProperty, setNameProperty] = useState('');
  const [clientProperty, setClientProperty] = useState('');

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (requestError: unknown) {
      setError(messageFrom(requestError));
    } finally {
      setBusy(false);
    }
  }

  function chooseFile(next: File | undefined) {
    if (!next) {
      return;
    }
    const tooLarge = next.size > MAX_FILE_BYTES;
    setFile(tooLarge ? null : next);
    setError(tooLarge ? 'Le fichier dépasse 5 Mo.' : '');
  }

  async function loadFilePreview(options: { sheet?: string; hasHeader?: boolean } = {}) {
    if (!file) {
      return;
    }
    const preview = await importsApi.previewFile(file, options);
    setFilePreview(preview);
    setUrlColumn(preview.suggested.url);
    setNameColumn(preview.suggested.name);
    setClientColumn(preview.suggested.clientName);
    setStep('mapping');
  }

  function apiSource(): ApiSource {
    if (authMode === 'none') {
      return { url: apiUrl.trim() };
    }
    return authMode === 'bearer'
      ? {
          url: apiUrl.trim(),
          headerName: 'Authorization',
          headerValue: `Bearer ${secret.trim()}`,
        }
      : { url: apiUrl.trim(), headerName: headerName.trim(), headerValue: secret.trim() };
  }

  function chooseRoot(path: string, preview: ApiPreview | null) {
    setRootPath(path);
    const root = preview?.roots.find((item) => item.path === path);
    if (root) {
      // Les propriétés sont triées : celle qui contient le plus d'adresses est la première.
      const best = root.properties[0];
      setUrlProperty(best && best.validUrls > 0 ? best.path : '');
      setNameProperty('');
      setClientProperty('');
    }
  }

  async function loadApiPreview() {
    const preview = await importsApi.previewApi(apiSource());
    setApiPreview(preview);
    chooseRoot(preview.roots[0].path, preview);
    setStep('mapping');
  }

  async function sendImport(dryRun: boolean) {
    let result: ImportReport;
    if (source === 'file') {
      if (!file || !filePreview || urlColumn === null) {
        return;
      }
      result = await importsApi.importFile(file, {
        sheet: filePreview.sheet ?? undefined,
        hasHeader: filePreview.hasHeader,
        urlColumn,
        nameColumn: nameColumn ?? undefined,
        clientNameColumn: clientColumn ?? undefined,
        dryRun,
      });
    } else {
      result = await importsApi.importApi({
        ...apiSource(),
        rootPath: rootPath.trim(),
        urlProperty: urlProperty.trim(),
        ...(nameProperty.trim() ? { nameProperty: nameProperty.trim() } : {}),
        ...(clientProperty.trim() ? { clientNameProperty: clientProperty.trim() } : {}),
        dryRun,
      });
    }
    setReport(result);
    setStep(dryRun ? 'review' : 'done');
    if (!dryRun) {
      onImported();
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step === 'source') {
      void run(() => (source === 'file' ? loadFilePreview() : loadApiPreview()));
    } else if (step === 'mapping') {
      void run(() => sendImport(true));
    } else if (step === 'review') {
      void run(() => sendImport(false));
    } else {
      onClose();
    }
  }

  function isReady(): boolean {
    if (step === 'source') {
      return source === 'file'
        ? file !== null
        : Boolean(
            apiUrl.trim() &&
              (authMode === 'none' || secret.trim()) &&
              (authMode !== 'header' || headerName.trim()),
          );
    }
    if (step === 'mapping') {
      return source === 'file'
        ? urlColumn !== null
        : Boolean(rootPath.trim() && urlProperty.trim());
    }
    return step === 'done' || (report?.accepted ?? 0) > 0;
  }

  const submitLabel: Record<Step, string> = {
    source: busy ? 'Analyse…' : 'Continuer',
    mapping: busy ? 'Vérification…' : 'Vérifier les adresses',
    review: busy ? 'Import…' : `Importer ${plural(report?.accepted ?? 0, 'site')}`,
    done: 'Fermer',
  };

  const root = apiPreview?.roots.find((item) => item.path === rootPath);
  const propertyOptions = (root?.properties ?? []).map(({ path, sample }) => ({
    path,
    detail: `${path === SELF_PATH ? 'l’élément lui-même : ' : ''}${sample || '(vide)'}`,
  }));

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <Box component="form" onSubmit={submit}>
        <DialogTitle className="dialog-heading">
          <Typography className="page-kicker">IMPORT DE SITES</Typography>
          <Typography component="span" className="dialog-title">
            {stepTitles[step]}
          </Typography>
        </DialogTitle>
        <DialogContent className="site-form">
          {step === 'source' && (
            <>
              <ToggleButtonGroup
                exclusive
                fullWidth
                size="small"
                color="primary"
                value={source}
                disabled={busy}
                aria-label="Source des sites"
                onChange={(_event, next: Source | null) => {
                  if (next) {
                    setSource(next);
                    setError('');
                  }
                }}
              >
                <ToggleButton value="file">Fichier CSV ou Excel</ToggleButton>
                <ToggleButton value="api">API externe</ToggleButton>
              </ToggleButtonGroup>
              {source === 'file' ? (
                <>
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
                      onChange={(event) => {
                        chooseFile(event.target.files?.[0]);
                        event.target.value = '';
                      }}
                    />
                  </Button>
                  <Typography className="dialog-description">
                    Formats CSV, XLS et XLSX, 5 Mo et 5 000 lignes maximum. Le type du fichier est
                    détecté automatiquement.
                  </Typography>
                </>
              ) : (
                <>
                  <TextField
                    autoFocus
                    required
                    fullWidth
                    type="url"
                    label="Adresse de l’API"
                    placeholder="https://api.exemple.fr/sites"
                    value={apiUrl}
                    onChange={(event) => setApiUrl(event.target.value)}
                    inputProps={{ maxLength: 2048 }}
                    helperText="L’API doit répondre en JSON à une requête GET."
                  />
                  <FormControl fullWidth>
                    <InputLabel id="import-auth-label">Authentification</InputLabel>
                    <Select
                      labelId="import-auth-label"
                      label="Authentification"
                      value={authMode}
                      onChange={(event) => setAuthMode(event.target.value as AuthMode)}
                    >
                      <MenuItem value="none">Aucune</MenuItem>
                      <MenuItem value="bearer">Jeton (Bearer)</MenuItem>
                      <MenuItem value="header">Clé dans un en-tête</MenuItem>
                    </Select>
                  </FormControl>
                  {authMode === 'header' && (
                    <TextField
                      required
                      fullWidth
                      label="Nom de l’en-tête"
                      value={headerName}
                      onChange={(event) => setHeaderName(event.target.value)}
                    />
                  )}
                  {authMode !== 'none' && (
                    <TextField
                      required
                      fullWidth
                      type="password"
                      autoComplete="new-password"
                      label={authMode === 'bearer' ? 'Jeton' : 'Clé'}
                      value={secret}
                      onChange={(event) => setSecret(event.target.value)}
                      helperText="Utilisé seulement pour cet import, jamais enregistré."
                    />
                  )}
                </>
              )}
            </>
          )}

          {step === 'mapping' && source === 'file' && filePreview && (
            <>
              <Alert severity="info">
                Fichier {filePreview.format} détecté
                {filePreview.delimiter &&
                  filePreview.columns.length > 1 &&
                  ` (séparateur : ${delimiterLabels[filePreview.delimiter] ?? filePreview.delimiter})`}
                , {plural(filePreview.rowCount, 'ligne')} de données.
              </Alert>
              {filePreview.sheets.length > 1 && (
                <FormControl fullWidth>
                  <InputLabel id="import-sheet-label">Feuille</InputLabel>
                  <Select
                    labelId="import-sheet-label"
                    label="Feuille"
                    disabled={busy}
                    value={filePreview.sheet ?? ''}
                    onChange={(event) => {
                      const sheet = event.target.value;
                      void run(() => loadFilePreview({ sheet }));
                    }}
                  >
                    {filePreview.sheets.map((sheet) => (
                      <MenuItem key={sheet} value={sheet}>
                        {sheet}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              )}
              <FormControlLabel
                control={
                  <Switch
                    disabled={busy}
                    checked={filePreview.hasHeader}
                    onChange={(event) => {
                      const hasHeader = event.target.checked;
                      void run(() =>
                        loadFilePreview({ sheet: filePreview.sheet ?? undefined, hasHeader }),
                      );
                    }}
                  />
                }
                label="La première ligne contient les titres des colonnes"
              />
              <ColumnSelect
                id="import-url-column"
                label="Colonne des adresses"
                preview={filePreview}
                value={urlColumn}
                onChange={setUrlColumn}
              />
              <ColumnSelect
                id="import-name-column"
                label="Colonne du nom"
                emptyLabel="Aucune : utiliser le nom de domaine"
                preview={filePreview}
                value={nameColumn}
                onChange={setNameColumn}
              />
              <ColumnSelect
                id="import-client-column"
                label="Colonne du client"
                emptyLabel="Aucune"
                preview={filePreview}
                value={clientColumn}
                onChange={setClientColumn}
              />
            </>
          )}

          {step === 'mapping' && source === 'api' && apiPreview && (
            <>
              <PathField
                required
                label="Chemin de la liste dans la réponse"
                helperText="Par exemple data.sites. Utilisez $ si la réponse est directement une liste."
                value={rootPath}
                options={apiPreview.roots.map(({ path, count }) => ({
                  path,
                  detail: `${path === SELF_PATH ? 'racine de la réponse · ' : ''}${plural(count, 'élément')}`,
                }))}
                onChange={(path) => chooseRoot(path, apiPreview)}
              />
              <PathField
                required
                label="Propriété de l’adresse"
                helperText="Par exemple url. Utilisez $ si chaque élément est directement une adresse."
                value={urlProperty}
                options={propertyOptions}
                onChange={setUrlProperty}
              />
              <PathField
                label="Propriété du nom (facultatif)"
                helperText="Sans choix, le nom de domaine est utilisé."
                value={nameProperty}
                options={propertyOptions}
                onChange={setNameProperty}
              />
              <PathField
                label="Propriété du client (facultatif)"
                helperText="Par exemple client.name."
                value={clientProperty}
                options={propertyOptions}
                onChange={setClientProperty}
              />
            </>
          )}

          {(step === 'review' || step === 'done') && report && <ReportView report={report} />}
          {error && <Alert severity="error">{error}</Alert>}
        </DialogContent>
        <DialogActions className="dialog-actions">
          {step !== 'done' && (
            <Button onClick={onClose} disabled={busy} className="cancel-action">
              Annuler
            </Button>
          )}
          {(step === 'mapping' || step === 'review') && (
            <Button
              disabled={busy}
              className="cancel-action"
              onClick={() => {
                setError('');
                setStep(step === 'review' ? 'mapping' : 'source');
              }}
            >
              Retour
            </Button>
          )}
          <Button
            type="submit"
            variant="contained"
            disabled={busy || !isReady()}
            className="primary-action"
          >
            {submitLabel[step]}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
