import { useState, type FormEvent } from 'react';
import { Alert, Box, Button, Link as MuiLink, Stack, TextField } from '@mui/material';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import { authApi } from '../api';
import { AuthShell } from '../AuthShell';

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setMessage('');
    if (newPassword !== confirmation) {
      setError('Les deux mots de passe ne correspondent pas.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await authApi.resetPassword(token, newPassword);
      setMessage(result.message);
    } catch (requestError: unknown) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'La réinitialisation n’a pas abouti. Demandez un nouveau lien.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      eyebrow="NOUVEAU MOT DE PASSE"
      title="Choisissez un nouveau mot de passe"
      description="Utilisez au moins 12 caractères pour sécuriser votre compte."
    >
      {token ? (
        <Box component="form" onSubmit={handleSubmit} className="auth-form">
          {message && <Alert severity="success">{message}</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            label="Nouveau mot de passe"
            type="password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            autoComplete="new-password"
            inputProps={{ minLength: 12, maxLength: 128 }}
            required
            fullWidth
            autoFocus
          />
          <TextField
            label="Confirmer le mot de passe"
            type="password"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            autoComplete="new-password"
            inputProps={{ minLength: 12, maxLength: 128 }}
            required
            fullWidth
          />
          {message ? (
            <Button component={RouterLink} to="/login" variant="contained" size="large">
              Aller à la connexion
            </Button>
          ) : (
            <Button
              type="submit"
              variant="contained"
              size="large"
              fullWidth
              disabled={submitting}
            >
              {submitting ? 'Modification…' : 'Modifier le mot de passe'}
            </Button>
          )}
        </Box>
      ) : (
        <Stack className="auth-form" spacing={2}>
          <Alert severity="warning">Le lien est absent ou incomplet.</Alert>
          <MuiLink component={RouterLink} to="/forgot-password" underline="hover">
            Demander un nouveau lien
          </MuiLink>
        </Stack>
      )}
    </AuthShell>
  );
}
