import { useEffect, useState, type ReactNode } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  LinearProgress,
  Stack,
  Typography,
} from '@mui/material';
import AccessTimeRoundedIcon from '@mui/icons-material/AccessTimeRounded';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import LanguageRoundedIcon from '@mui/icons-material/LanguageRounded';
import MonitorHeartRoundedIcon from '@mui/icons-material/MonitorHeartRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import TimelineRoundedIcon from '@mui/icons-material/TimelineRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import {
  dashboardApi,
  incidentsApi,
  runsApi,
  type DashboardData,
  type Incident,
  type ManualRun,
  type SessionUser,
} from '../api';
import { StatusPill } from '../StatusPill';
import {
  formatDateTime,
  formatDuration,
  formatShortDate,
  statusLabel,
} from '../presentation';

function messageFrom(error: unknown): string {
  return error instanceof Error ? error.message : 'Le tableau de bord est indisponible.';
}

function SummaryCard({
  label,
  value,
  detail,
  icon,
  tone,
}: {
  label: string;
  value: number;
  detail: string;
  icon: ReactNode;
  tone: string;
}) {
  return (
    <Box className="summary-card">
      <Box className={`summary-icon summary-${tone}`}>{icon}</Box>
      <Typography className="summary-label">{label}</Typography>
      <Typography className="summary-value">{value.toLocaleString('fr-FR')}</Typography>
      <Typography className="summary-detail">{detail}</Typography>
    </Box>
  );
}

function DurationChart({ checks }: { checks: DashboardData['recentChecks'] }) {
  if (checks.length === 0) {
    return (
      <Box className="empty-chart">
        <TimelineRoundedIcon />
        <Typography>Aucun contrôle récent à représenter.</Typography>
      </Box>
    );
  }

  const points = [...checks].reverse();
  const width = 680;
  const height = 172;
  const maxDuration = Math.max(...points.map((check) => check.durationMs), 1);
  const coordinates = points.map((check, index) => {
    const x = points.length === 1 ? width / 2 : 20 + (index * (width - 40)) / (points.length - 1);
    const y = height - 24 - (Math.max(0, check.durationMs) / maxDuration) * (height - 50);
    return { x, y, check };
  });
  const line = coordinates.map(({ x, y }) => `${x},${y}`).join(' ');
  const area = `${coordinates[0].x},${height - 22} ${line} ${coordinates[coordinates.length - 1].x},${height - 22}`;

  return (
    <Box className="duration-chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Durée des ${points.length} derniers contrôles`}
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="duration-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#3978f6" stopOpacity=".22" />
            <stop offset="100%" stopColor="#3978f6" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[35, 75, 115, 150].map((y) => (
          <line key={y} x1="0" x2={width} y1={y} y2={y} className="chart-grid-line" />
        ))}
        <polygon points={area} fill="url(#duration-fill)" />
        <polyline points={line} className="chart-line" />
        {coordinates.map(({ x, y, check }) => (
          <circle key={check.id} cx={x} cy={y} r="4" className="chart-point">
            <title>
              {check.site.name} · {formatDuration(check.durationMs)} · {formatDateTime(check.startedAt)}
            </title>
          </circle>
        ))}
      </svg>
      <Box className="chart-labels" aria-hidden="true">
        <Typography variant="caption">{formatShortDate(points[0].startedAt)}</Typography>
        <Typography variant="caption">
          {formatShortDate(points[Math.floor((points.length - 1) / 2)].startedAt)}
        </Typography>
        <Typography variant="caption">{formatShortDate(points[points.length - 1].startedAt)}</Typography>
      </Box>
    </Box>
  );
}

function RunCard({ run }: { run: ManualRun }) {
  const finishedPages = run.completedPages + run.failedPages;
  const progress = run.totalPages > 0
    ? Math.min(100, Math.round((finishedPages / run.totalPages) * 100))
    : null;

  return (
    <Box className="run-row">
      <Box className="run-row-top">
        <Box>
          <Typography className="run-title">
            {run.kind === 'BATCH' ? 'Contrôle groupé' : 'Contrôle de site'}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {formatDateTime(run.createdAt)}
          </Typography>
        </Box>
        <StatusPill status={run.status} />
      </Box>
      <Typography className="run-progress-copy">
        {progress !== null
          ? `${finishedPages} / ${run.totalPages} pages contrôlées`
          : `${run.completedSites + run.failedSites} / ${run.totalSites} sites traités`}
      </Typography>
      {progress !== null && (
        <LinearProgress
          className="run-progress"
          variant="determinate"
          value={progress}
          aria-label={`Progression du contrôle : ${progress} %`}
        />
      )}
      {run.status === 'FAILED' && run.error && (
        <Typography className="run-error">{run.error}</Typography>
      )}
    </Box>
  );
}

export function DashboardPage() {
  const user = useOutletContext<SessionUser>();
  const navigate = useNavigate();
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [runs, setRuns] = useState<ManualRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void Promise.all([
      dashboardApi.get(),
      incidentsApi.listOpen(5),
      runsApi.list(5),
    ])
      .then(([dashboardResult, incidentResult, runResult]) => {
        if (!active) {
          return;
        }
        setDashboard(dashboardResult);
        setIncidents(incidentResult.data);
        setRuns(runResult.data);
      })
      .catch((requestError: unknown) => {
        if (active) {
          setError(messageFrom(requestError));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [refreshKey]);

  if (loading && !dashboard) {
    return (
      <Box className="page-loading">
        <CircularProgress aria-label="Chargement du tableau de bord" />
      </Box>
    );
  }

  if (error && !dashboard) {
    return (
      <Stack spacing={2}>
        <Alert severity="error">{error}</Alert>
        <Button
          className="primary-action"
          startIcon={<RefreshRoundedIcon />}
          onClick={() => setRefreshKey((key) => key + 1)}
        >
          Réessayer
        </Button>
      </Stack>
    );
  }

  if (!dashboard) {
    return null;
  }

  const { indicators, recentChecks } = dashboard;
  const latestCheck = recentChecks[0];
  const summary = [
    {
      label: 'Sites surveillés',
      value: indicators.trackedSites,
      detail: 'Surveillance activée',
      icon: <LanguageRoundedIcon />,
      tone: 'blue',
    },
    {
      label: 'Sites en panne',
      value: indicators.brokenSites,
      detail: 'État actuel',
      icon: <ErrorOutlineRoundedIcon />,
      tone: 'red',
    },
    {
      label: 'Incidents ouverts',
      value: indicators.openIncidents,
      detail: 'À traiter',
      icon: <WarningAmberRoundedIcon />,
      tone: 'orange',
    },
    {
      label: 'Contrôles terminés',
      value: indicators.completedChecks,
      detail: 'Historique disponible',
      icon: <TaskAltRoundedIcon />,
      tone: 'green',
    },
    {
      label: 'Tâches en cours',
      value: indicators.runningRuns,
      detail: 'Contrôles manuels',
      icon: <AccessTimeRoundedIcon />,
      tone: 'purple',
    },
  ];

  return (
    <Stack className="dashboard-page" spacing={2.25}>
      <Box className="page-heading">
        <Box>
          <Typography className="page-kicker">VOTRE ESPACE</Typography>
          <Typography component="h1" className="page-title">
            Vue d’ensemble
          </Typography>
          <Typography className="page-subtitle">
            Bonjour {user.organizationName} — voici l’état de votre surveillance.
          </Typography>
        </Box>
        <Box className="page-heading-actions">
          <Box className="last-check-indicator">
            <span className="live-dot" />
            <Box>
              <Typography variant="caption">Dernier contrôle</Typography>
              <Typography variant="body2" fontWeight={700}>
                {formatDateTime(latestCheck?.startedAt)}
              </Typography>
            </Box>
          </Box>
          <Button
            className="primary-action"
            startIcon={<RefreshRoundedIcon />}
            onClick={() => setRefreshKey((key) => key + 1)}
            disabled={loading}
          >
            Actualiser
          </Button>
        </Box>
      </Box>

      {error && <Alert severity="warning">{error}</Alert>}

      <Box className="summary-grid">
        {summary.map((item) => (
          <SummaryCard key={item.label} {...item} />
        ))}
      </Box>

      <Box className="dashboard-columns">
        <Stack spacing={2.25}>
          <Box component="section" className="panel-card">
            <Box className="panel-heading">
              <Box>
                <Typography component="h2" className="panel-title">
                  Activité des contrôles
                </Typography>
                <Typography className="panel-subtitle">
                  Durée réelle des derniers contrôles
                </Typography>
              </Box>
              <Box className="panel-icon">
                <TimelineRoundedIcon fontSize="small" />
              </Box>
            </Box>
            <DurationChart checks={recentChecks} />
            {recentChecks.length > 0 && (
              <Box className="chart-legend">
                <span className="legend-dot" />
                <Typography variant="caption">
                  {recentChecks.length} contrôles affichés · durées mesurées
                </Typography>
              </Box>
            )}
          </Box>

          <Box component="section" id="checks" className="panel-card">
            <Box className="panel-heading">
              <Box>
                <Typography component="h2" className="panel-title">
                  Contrôles récents
                </Typography>
                <Typography className="panel-subtitle">
                  Derniers résultats enregistrés
                </Typography>
              </Box>
              <Button
                className="text-action"
                onClick={() => navigate('/sites')}
              >
                Voir les sites
              </Button>
            </Box>
            {recentChecks.length === 0 ? (
              <Box className="empty-state">
                <MonitorHeartRoundedIcon />
                <Typography>Aucun contrôle enregistré pour le moment.</Typography>
              </Box>
            ) : (
              <Stack className="activity-list">
                {recentChecks.slice(0, 6).map((check) => (
                  <Box className="activity-row" key={check.id}>
                    <Box className="activity-site-icon">
                      <LanguageRoundedIcon fontSize="small" />
                    </Box>
                    <Box className="activity-copy">
                      <Typography variant="body2" fontWeight={700} noWrap>
                        {check.site.name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {formatDateTime(check.startedAt)} · {formatDuration(check.durationMs)}
                      </Typography>
                    </Box>
                    <StatusPill status={check.verdict ?? check.site.currentState} />
                  </Box>
                ))}
              </Stack>
            )}
          </Box>
        </Stack>

        <Stack spacing={2.25}>
          <Box component="section" id="incidents" className="panel-card">
            <Box className="panel-heading">
              <Box>
                <Typography component="h2" className="panel-title">
                  Incidents récents
                </Typography>
                <Typography className="panel-subtitle">
                  Incidents actuellement ouverts
                </Typography>
              </Box>
              <Box className="panel-count">{incidents.length}</Box>
            </Box>
            {incidents.length === 0 ? (
              <Box className="empty-state compact">
                <TaskAltRoundedIcon />
                <Typography>Aucun incident ouvert.</Typography>
              </Box>
            ) : (
              <Stack className="incident-list">
                {incidents.map((incident) => (
                  <Box
                    className="incident-row"
                    key={incident.id}
                    component={Link}
                    to={`/sites?q=${encodeURIComponent(incident.site.name)}`}
                  >
                    <Box className="incident-mark">
                      <ErrorOutlineRoundedIcon fontSize="small" />
                    </Box>
                    <Box className="incident-copy">
                      <Typography variant="body2" fontWeight={700} noWrap>
                        {incident.site.name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {incident.lastCheck?.reason || statusLabel(incident.type)}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        Ouvert le {formatDateTime(incident.openedAt)}
                      </Typography>
                    </Box>
                    <StatusPill status="OPEN" />
                  </Box>
                ))}
              </Stack>
            )}
          </Box>

          <Box component="section" id="runs" className="panel-card">
            <Box className="panel-heading">
              <Box>
                <Typography component="h2" className="panel-title">
                  État des tâches
                </Typography>
                <Typography className="panel-subtitle">
                  Exécutions manuelles récentes
                </Typography>
              </Box>
              <Box className="panel-icon">
                <AccessTimeRoundedIcon fontSize="small" />
              </Box>
            </Box>
            {runs.length === 0 ? (
              <Box className="empty-state compact">
                <AccessTimeRoundedIcon />
                <Typography>Aucune tâche manuelle récente.</Typography>
              </Box>
            ) : (
              <Stack className="run-list">
                {runs.slice(0, 4).map((run) => (
                  <RunCard key={run.id} run={run} />
                ))}
              </Stack>
            )}
          </Box>
        </Stack>
      </Box>
    </Stack>
  );
}
