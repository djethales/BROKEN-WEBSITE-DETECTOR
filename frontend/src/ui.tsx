import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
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
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { Pagination } from './api';

export function errorMessage(error: unknown, fallback = 'La demande n’a pas abouti.'): string {
  return error instanceof Error ? error.message : fallback;
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count.toLocaleString('fr-FR')} ${count > 1 ? pluralForm : singular}`;
}

export interface Loaded<T> {
  data: T | null;
  loading: boolean;
  error: string;
  reload: () => void;
}

/**
 * Charge des données et les recharge quand `key` change. Pendant un simple
 * rechargement, les données affichées restent en place ; une réponse dépassée
 * par une demande plus récente est ignorée.
 */
export function useLoad<T>(key: string, load: () => Promise<T>): Loaded<T> {
  const [state, setState] = useState<{ key: string; data: T | null; error: string }>({
    key,
    data: null,
    error: '',
  });
  const [loading, setLoading] = useState(true);
  const latest = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(() => {
    const request = ++latest.current;
    setLoading(true);
    loadRef
      .current()
      .then(
        (data) => request === latest.current && setState({ key, data, error: '' }),
        (error: unknown) =>
          request === latest.current &&
          setState((current) => ({
            key,
            data: current.key === key ? current.data : null,
            error: errorMessage(error),
          })),
      )
      .finally(() => {
        if (request === latest.current) {
          setLoading(false);
        }
      });
  }, [key]);

  useEffect(() => {
    reload();
    return () => {
      latest.current += 1;
    };
  }, [reload]);

  const current = state.key === key;
  return {
    data: current ? state.data : null,
    error: current ? state.error : '',
    loading: loading || !current,
    reload,
  };
}

/** Chargement initial, erreur avec nouvel essai, ou contenu. */
export function LoadState<T>({
  state,
  label,
  children,
}: {
  state: Loaded<T>;
  label: string;
  children: (data: T) => ReactNode;
}) {
  if (state.data === null) {
    return state.error ? (
      <Box className="empty-state sites-empty">
        <Alert severity="error">{state.error}</Alert>
        <Button className="filter-submit" onClick={state.reload} disabled={state.loading}>
          Réessayer
        </Button>
      </Box>
    ) : (
      <Box className="page-loading">
        <CircularProgress aria-label={label} />
      </Box>
    );
  }
  return (
    <>
      {state.error && (
        <Alert severity="warning" className="inline-alert">
          {state.error}
        </Alert>
      )}
      {children(state.data)}
    </>
  );
}

export function PageHeading({
  kicker,
  title,
  subtitle,
  children,
}: {
  kicker: string;
  title: string;
  subtitle?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Box className="page-heading">
      <Box className="page-heading-copy">
        <Typography className="page-kicker">{kicker}</Typography>
        <Typography component="h1" className="page-title">
          {title}
        </Typography>
        {subtitle && (
          <Typography component="div" className="page-subtitle">
            {subtitle}
          </Typography>
        )}
      </Box>
      {children && <Box className="page-heading-actions">{children}</Box>}
    </Box>
  );
}

export function Panel({
  title,
  subtitle,
  action,
  children,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Box component="section" className="panel-card" aria-label={title}>
      <Box className="panel-heading">
        <Box>
          <Typography component="h2" className="panel-title">
            {title}
          </Typography>
          {subtitle && <Typography className="panel-subtitle">{subtitle}</Typography>}
        </Box>
        {action}
      </Box>
      {children}
    </Box>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <Box className="empty-state">
      <Typography component="h3" className="empty-state-title">
        {title}
      </Typography>
      {children && (
        <Typography component="div" className="empty-state-copy">
          {children}
        </Typography>
      )}
    </Box>
  );
}

export function PaginationBar({
  pagination,
  disabled,
  onChange,
}: {
  pagination: Pagination;
  disabled?: boolean;
  /** Numéro de page, à partir de 1. */
  onChange: (page: number) => void;
}) {
  const { page, totalPages } = pagination;
  if (totalPages <= 1 && page === 1) {
    return null;
  }
  return (
    <Box className="pagination-bar">
      <Typography variant="caption">
        Page {page} sur {Math.max(totalPages, 1)}
      </Typography>
      <Box className="pagination-actions">
        <Button
          className="filter-submit"
          disabled={disabled || page <= 1}
          onClick={() => onChange(page - 1)}
        >
          Précédent
        </Button>
        <Button
          className="filter-submit"
          disabled={disabled || page >= totalPages}
          onClick={() => onChange(page + 1)}
        >
          Suivant
        </Button>
      </Box>
    </Box>
  );
}

/** Confirmation d'une action : reste ouverte et affiche l'erreur si elle échoue. */
export function ConfirmDialog({
  title,
  confirmLabel,
  danger,
  askPassword,
  children,
  onConfirm,
  onClose,
}: {
  title: string;
  confirmLabel: string;
  danger?: boolean;
  /** Demande le mot de passe et le transmet à `onConfirm`. */
  askPassword?: boolean;
  children: ReactNode;
  onConfirm: (password: string) => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');

  async function confirm(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onConfirm(password);
      onClose();
    } catch (confirmError: unknown) {
      setError(errorMessage(confirmError));
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <Box component="form" onSubmit={(event: FormEvent) => void confirm(event)}>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <Stack spacing={1.5}>
            <Typography component="div">{children}</Typography>
            {askPassword && (
              <TextField
                autoFocus
                required
                fullWidth
                type="password"
                label="Votre mot de passe"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                slotProps={{ htmlInput: { maxLength: 128, autoComplete: 'current-password' } }}
              />
            )}
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions className="dialog-actions">
          <Button className="cancel-action" disabled={busy} onClick={onClose}>
            Annuler
          </Button>
          <Button
            type="submit"
            variant="contained"
            color={danger ? 'error' : 'primary'}
            disabled={busy || (askPassword && !password)}
          >
            {busy ? 'Envoi…' : confirmLabel}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

/** Liste déroulante de filtre, avec un choix vide « tous ». */
export function FilterSelect<T extends string>({
  label,
  allLabel,
  value,
  options,
  onChange,
}: {
  label: string;
  allLabel: string;
  value: T | '';
  options: Array<{ value: T; label: string }>;
  onChange: (value: T | '') => void;
}) {
  const labelId = useId();
  return (
    <FormControl size="small" className="filter-select">
      <InputLabel id={labelId} shrink>
        {label}
      </InputLabel>
      <Select
        labelId={labelId}
        label={label}
        displayEmpty
        notched
        value={value}
        onChange={(event) => onChange(event.target.value as T | '')}
      >
        <MenuItem value="">{allLabel}</MenuItem>
        {options.map((option) => (
          <MenuItem key={option.value} value={option.value}>
            {option.label}
          </MenuItem>
        ))}
      </Select>
    </FormControl>
  );
}
