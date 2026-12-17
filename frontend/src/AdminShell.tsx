import { createContext, useCallback, useContext, useEffect, useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  IconButton,
  InputBase,
  Stack,
  Typography,
} from '@mui/material';
import DashboardRoundedIcon from '@mui/icons-material/DashboardRounded';
import LanguageRoundedIcon from '@mui/icons-material/LanguageRounded';
import LogoutRoundedIcon from '@mui/icons-material/LogoutRounded';
import MonitorHeartRoundedIcon from '@mui/icons-material/MonitorHeartRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import RuleRoundedIcon from '@mui/icons-material/RuleRounded';
import SettingsRoundedIcon from '@mui/icons-material/SettingsRounded';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ApiError, authApi, type SessionUser, type UserOrganization } from './api';
import { OrganizationSwitcher } from './OrganizationSwitcher';
import { roleLabel } from './presentation';

const navigation = [
  { label: 'Tableau de bord', to: '/dashboard', icon: DashboardRoundedIcon },
  { label: 'Sites surveillés', to: '/sites', icon: MonitorHeartRoundedIcon },
  { label: 'Incidents', to: '/incidents', icon: WarningAmberRoundedIcon },
  { label: 'Exécutions', to: '/runs', icon: HistoryRoundedIcon },
  { label: 'Règles', to: '/rules', icon: RuleRoundedIcon },
  { label: 'Organisation', to: '/organization', icon: GroupsRoundedIcon },
];

const settingsLink = { label: 'Paramètres généraux', to: '/settings', icon: SettingsRoundedIcon };

const RefreshUserContext = createContext<() => Promise<void>>(async () => undefined);

/** Relit la session, par exemple après un changement du nom de l'organisation. */
export const useRefreshUser = () => useContext(RefreshUserContext);

const SwitchOrganizationContext = createContext<(organizationId: string) => Promise<void>>(
  async () => undefined,
);

/** Fait passer la session dans une autre organisation de l'utilisateur. */
export const useSwitchOrganization = () => useContext(SwitchOrganizationContext);

/** Le cookie est commun aux onglets : ils doivent tous suivre le changement. */
const ORGANIZATION_CHANNEL = 'organization-switch';

export function AdminShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [organizations, setOrganizations] = useState<UserOrganization[]>([]);
  const [switching, setSwitching] = useState(false);
  const [search, setSearch] = useState('');

  const loadSession = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      setUser(await authApi.currentUser());
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 401) {
        navigate('/login', { replace: true });
        return;
      }
      setLoadError(
        error instanceof Error ? error.message : 'Impossible de vérifier votre session.',
      );
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  // Sans cette liste, l'application reste utilisable : seul le menu de choix manque.
  const loadOrganizations = useCallback(async () => {
    try {
      setOrganizations((await authApi.organizations()).data);
    } catch {
      // La prochaine actualisation de la session réessaiera.
    }
  }, []);

  const userId = user?.userId;
  useEffect(() => {
    if (userId) {
      void loadOrganizations();
    }
  }, [userId, loadOrganizations]);

  const refreshUser = useCallback(async () => {
    const [current] = await Promise.all([authApi.currentUser(), loadOrganizations()]);
    setUser(current);
  }, [loadOrganizations]);

  useEffect(() => {
    const channel = new BroadcastChannel(ORGANIZATION_CHANNEL);
    channel.onmessage = () => {
      navigate('/dashboard');
      void loadSession();
      void loadOrganizations();
    };
    return () => channel.close();
  }, [navigate, loadSession, loadOrganizations]);

  const switchOrganization = useCallback(
    async (organizationId: string) => {
      setActionError('');
      setSwitching(true);
      try {
        const next = await authApi.switchOrganization(organizationId);
        // Les fiches ouvertes appartiennent à l'organisation quittée.
        navigate('/dashboard');
        setSearch('');
        setUser(next);
        const channel = new BroadcastChannel(ORGANIZATION_CHANNEL);
        channel.postMessage(organizationId);
        channel.close();
      } catch (error: unknown) {
        if (error instanceof ApiError && error.status === 401) {
          navigate('/login', { replace: true });
          return;
        }
        setActionError(
          error instanceof Error ? error.message : 'Le changement d’organisation n’a pas abouti.',
        );
      } finally {
        setSwitching(false);
      }
    },
    [navigate],
  );

  async function handleLogout() {
    setActionError('');
    try {
      await authApi.logout();
      navigate('/login', { replace: true });
    } catch (error: unknown) {
      setActionError(
        error instanceof Error ? error.message : 'La déconnexion n’a pas abouti.',
      );
    }
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = search.trim();
    navigate(query ? `/sites?q=${encodeURIComponent(query)}` : '/sites');
  }

  if (loading) {
    return (
      <Box className="loading-page">
        <CircularProgress aria-label="Vérification de la session" />
      </Box>
    );
  }

  if (!user) {
    return (
      <Box className="loading-page">
        <Stack alignItems="center" spacing={2}>
          <Typography role="alert" color="error">
            {loadError || 'Votre session n’est pas disponible.'}
          </Typography>
          <Button variant="contained" onClick={() => void loadSession()}>
            Réessayer
          </Button>
        </Stack>
      </Box>
    );
  }

  const links = user.isPlatformOwner ? [...navigation, settingsLink] : navigation;
  const initials = user.email.slice(0, 1).toUpperCase();

  return (
    <Box className="admin-page">
      <Box className="admin-frame">
        <Box component="aside" className="admin-sidebar">
          <Box className="admin-brand">
            <Box className="admin-brand-mark">
              <LanguageRoundedIcon />
            </Box>
            <Box className="admin-brand-copy">
              <Typography fontWeight={800} noWrap>
                Broken Website Detector
              </Typography>
              <Typography variant="caption">surveillance web</Typography>
            </Box>
          </Box>

          <Typography className="nav-caption">ESPACE DE TRAVAIL</Typography>
          <Box component="nav" aria-label="Navigation principale" className="admin-nav">
            {links.map(({ label, to, icon: Icon }) => {
              const isSelected =
                location.pathname === to || location.pathname.startsWith(`${to}/`);
              return (
                <Link
                  key={to}
                  to={to}
                  aria-label={label}
                  aria-current={isSelected ? 'page' : undefined}
                  className={`admin-nav-link${isSelected ? ' is-active' : ''}`}
                  title={label}
                >
                  <Icon fontSize="small" />
                  <span>{label}</span>
                </Link>
              );
            })}
          </Box>

          <Box className="sidebar-bottom">
            <OrganizationSwitcher
              user={user}
              organizations={organizations}
              disabled={switching}
              onSwitch={(organizationId) => void switchOrganization(organizationId)}
            />
            <Button
              className="sidebar-logout"
              startIcon={<LogoutRoundedIcon />}
              onClick={() => void handleLogout()}
            >
              Se déconnecter
            </Button>
          </Box>
        </Box>

        <Box className="admin-workspace">
          <Box component="header" className="admin-topbar">
            <Box component="form" className="global-search" role="search" onSubmit={submitSearch}>
              <SearchRoundedIcon fontSize="small" />
              <InputBase
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Rechercher un site..."
                inputProps={{ 'aria-label': 'Rechercher un site' }}
              />
              <IconButton type="submit" size="small" aria-label="Lancer la recherche">
                <SearchRoundedIcon fontSize="small" />
              </IconButton>
            </Box>
            <Box className="topbar-profile">
              <Box className="profile-avatar" aria-hidden="true">
                {initials}
              </Box>
              <Box className="profile-copy">
                <Typography variant="body2" fontWeight={700} noWrap>
                  {user.email}
                </Typography>
                <Typography variant="caption">{roleLabel(user.role)}</Typography>
              </Box>
              <IconButton
                className="topbar-logout"
                aria-label="Se déconnecter"
                onClick={() => void handleLogout()}
              >
                <LogoutRoundedIcon fontSize="small" />
              </IconButton>
            </Box>
          </Box>

          <Box component="main" className="admin-content">
            {actionError && (
              <Alert severity="error" onClose={() => setActionError('')}>
                {actionError}
              </Alert>
            )}
            <RefreshUserContext.Provider value={refreshUser}>
              <SwitchOrganizationContext.Provider value={switchOrganization}>
                {/* La clé recrée la page : aucune donnée de l'autre organisation ne reste. */}
                <Outlet key={user.organizationId} context={user} />
              </SwitchOrganizationContext.Provider>
            </RefreshUserContext.Provider>
          </Box>
        </Box>
      </Box>
    </Box>
  );
}
