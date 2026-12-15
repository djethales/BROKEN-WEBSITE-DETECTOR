import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Container,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { ApiError, authApi, type SessionUser } from './api';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { LoginPage } from './pages/LoginPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';

function SignedInPage() {
  const navigate = useNavigate();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void authApi
      .currentUser()
      .then((currentUser) => {
        if (active) {
          setUser(currentUser);
        }
      })
      .catch((requestError: unknown) => {
        if (!active) {
          return;
        }
        if (requestError instanceof ApiError && requestError.status === 401) {
          navigate('/login', { replace: true });
          return;
        }
        setError(
          requestError instanceof Error
            ? requestError.message
            : 'Impossible de charger votre session.',
        );
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [navigate]);

  async function handleLogout() {
    try {
      await authApi.logout();
      navigate('/login', { replace: true });
    } catch (logoutError: unknown) {
      setError(
        logoutError instanceof Error
          ? logoutError.message
          : 'La déconnexion n’a pas abouti.',
      );
    }
  }

  if (loading) {
    return (
      <Box className="loading-page">
        <CircularProgress aria-label="Chargement de la session" />
      </Box>
    );
  }

  return (
    <Container maxWidth="sm" className="signed-in-page">
      <Paper className="signed-in-card" elevation={0}>
        <Typography className="auth-eyebrow">SESSION ACTIVE</Typography>
        <Typography component="h1" variant="h4" fontWeight={750}>
          Bonjour{user ? `, ${user.organizationName}` : ''}
        </Typography>
        <Typography color="text.secondary">
          Votre connexion à Broken Website Detector est établie.
        </Typography>
        {error && <Alert severity="error">{error}</Alert>}
        {user && (
          <Stack spacing={0.5} className="session-details">
            <Typography variant="body2">{user.email}</Typography>
            <Typography variant="body2" color="text.secondary">
              Rôle : {user.role}
            </Typography>
          </Stack>
        )}
        <Button variant="contained" onClick={() => void handleLogout()}>
          Se déconnecter
        </Button>
      </Paper>
    </Container>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/dashboard" element={<SignedInPage />} />
      <Route path="/" element={<Navigate to="/login" replace />} />
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  );
}
