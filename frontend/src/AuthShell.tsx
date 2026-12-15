import type { ReactNode } from 'react';
import { Box, Paper, Stack, Typography } from '@mui/material';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import LanguageRoundedIcon from '@mui/icons-material/LanguageRounded';
import SecurityRoundedIcon from '@mui/icons-material/SecurityRounded';

interface AuthShellProps {
  eyebrow: string;
  title: string;
  description: string;
  children: ReactNode;
}

export function AuthShell({ eyebrow, title, description, children }: AuthShellProps) {
  return (
    <Box className="auth-page">
      <Paper className="auth-card" elevation={0}>
        <Box component="aside" className="auth-aside">
          <Box className="brand">
            <Box className="brand-mark">
              <LanguageRoundedIcon />
            </Box>
            <Typography variant="subtitle1" fontWeight={750}>
              Broken Website Detector
            </Typography>
          </Box>

          <Box className="aside-copy">
            <Typography className="aside-kicker">SURVEILLANCE WEB, SIMPLIFIÉE</Typography>
            <Typography component="p" className="aside-title">
              Vos sites,
              <br />
              toujours sous contrôle.
            </Typography>
            <Typography className="aside-description">
              Repérez les incidents et suivez la santé de vos pages depuis un seul endroit.
            </Typography>
          </Box>

          <Stack className="status-preview" direction="row" alignItems="center" spacing={1.5}>
            <Box className="status-icon">
              <CheckCircleRoundedIcon fontSize="small" />
            </Box>
            <Box>
              <Typography variant="body2" fontWeight={700}>
                Surveillance active
              </Typography>
              <Typography variant="caption" className="aside-muted">
                Vos vérifications, en toute sécurité
              </Typography>
            </Box>
            <Box className="status-dot" />
          </Stack>
        </Box>

        <Box component="main" className="auth-content">
          <Stack className="secure-label" direction="row" alignItems="center" spacing={0.75}>
            <SecurityRoundedIcon fontSize="small" />
            <Typography variant="caption">Connexion sécurisée</Typography>
          </Stack>
          <Typography className="auth-eyebrow">{eyebrow}</Typography>
          <Typography component="h1" className="auth-title">
            {title}
          </Typography>
          <Typography className="auth-description">{description}</Typography>
          {children}
          <Stack className="auth-footnote" direction="row" alignItems="center" spacing={0.75}>
            <SecurityRoundedIcon fontSize="small" />
            <Typography variant="caption">Vos données restent protégées.</Typography>
          </Stack>
        </Box>
      </Paper>
      <Typography className="page-caption" variant="caption">
        Une surveillance claire pour des sites plus fiables.
      </Typography>
    </Box>
  );
}
