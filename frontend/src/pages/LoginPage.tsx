import { useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  FormControl,
  InputLabel,
  Link as MuiLink,
  MenuItem,
  Select,
  Stack,
  TextField,
} from '@mui/material';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { ApiError, authApi, type OrganizationOption } from '../api';
import { AuthShell } from '../AuthShell';

export function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [organizationId, setOrganizationId] = useState('');
  const [organizations, setOrganizations] = useState<OrganizationOption[]>([]);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await authApi.login(email, password, organizationId || undefined);
      navigate('/dashboard', { replace: true });
    } catch (requestError: unknown) {
      if (requestError instanceof ApiError && requestError.organizations.length > 0) {
        setOrganizations(requestError.organizations);
        if (requestError.organizations.length === 1) {
          setOrganizationId(requestError.organizations[0].id);
        }
        setError('Sélectionnez votre organisation, puis relancez la connexion.');
      } else {
        setError(
          requestError instanceof Error
            ? requestError.message
            : 'La connexion n’a pas abouti. Réessayez.',
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      eyebrow="BIENVENUE"
      title="Connectez-vous"
      description="Accédez à votre espace de surveillance."
    >
      <Box component="form" onSubmit={handleSubmit} className="auth-form">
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
        <TextField
          label="Mot de passe"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          required
          fullWidth
        />
        {organizations.length > 0 && (
          <FormControl fullWidth required>
            <InputLabel id="organization-label">Organisation</InputLabel>
            <Select
              labelId="organization-label"
              label="Organisation"
              value={organizationId}
              onChange={(event) => setOrganizationId(event.target.value)}
            >
              {organizations.map((organization) => (
                <MenuItem key={organization.id} value={organization.id}>
                  {organization.name}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        )}
        <Stack direction="row" justifyContent="flex-end">
          <MuiLink component={RouterLink} to="/forgot-password" underline="hover">
            Mot de passe oublié ?
          </MuiLink>
        </Stack>
        <Button
          type="submit"
          variant="contained"
          size="large"
          fullWidth
          disabled={submitting}
        >
          {submitting ? 'Connexion…' : 'Se connecter'}
        </Button>
      </Box>
    </AuthShell>
  );
}
