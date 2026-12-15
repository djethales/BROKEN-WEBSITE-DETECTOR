import { useState, type FormEvent } from 'react';
import { Alert, Box, Button, Link as MuiLink, Stack, TextField } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { authApi } from '../api';
import { AuthShell } from '../AuthShell';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setMessage('');
    setSubmitting(true);
    try {
      const result = await authApi.forgotPassword(email);
      setMessage(result.message);
    } catch (requestError: unknown) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'La demande n’a pas abouti. Réessayez plus tard.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      eyebrow="RÉCUPÉRATION DU COMPTE"
      title="Mot de passe oublié ?"
      description="Saisissez votre adresse courriel. Si un compte y est associé, nous vous enverrons un lien de réinitialisation."
    >
      <Box component="form" onSubmit={handleSubmit} className="auth-form">
        {message && <Alert severity="success">{message}</Alert>}
        {error && <Alert severity="error">{error}</Alert>}
        <TextField
          label="Adresse courriel"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete="email"
          required
          fullWidth
          autoFocus
        />
        <Button
          type="submit"
          variant="contained"
          size="large"
          fullWidth
          disabled={submitting}
        >
          {submitting ? 'Envoi…' : 'Envoyer le lien'}
        </Button>
        <Stack alignItems="center">
          <MuiLink component={RouterLink} to="/login" underline="hover">
            Retour à la connexion
          </MuiLink>
        </Stack>
      </Box>
    </AuthShell>
  );
}
