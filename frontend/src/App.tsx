import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AdminShell } from './AdminShell';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { LoginPage } from './pages/LoginPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { DashboardPage } from './pages/DashboardPage';
import { IncidentDetailPage, IncidentsPage } from './pages/IncidentsPage';
import { OrganizationPage } from './pages/OrganizationPage';
import { RulesPage } from './pages/RulesPage';
import { RunsPage } from './pages/RunsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SiteDetailPage } from './pages/SiteDetailPage';
import { SitesPage } from './pages/SitesPage';

export default function App() {
  const { pathname } = useLocation();

  useEffect(() => {
    const titles: Record<string, string> = {
      '/login': 'Connexion — Broken Website Detector',
      '/forgot-password': 'Mot de passe oublié — Broken Website Detector',
      '/reset-password': 'Réinitialiser le mot de passe — Broken Website Detector',
      '/dashboard': 'Tableau de bord — Broken Website Detector',
      '/sites': 'Sites surveillés — Broken Website Detector',
      '/incidents': 'Incidents — Broken Website Detector',
      '/runs': 'Exécutions — Broken Website Detector',
      '/rules': 'Règles — Broken Website Detector',
      '/organization': 'Organisation — Broken Website Detector',
      '/settings': 'Paramètres généraux — Broken Website Detector',
    };
    const section = `/${pathname.split('/')[1]}`;
    document.title = titles[pathname] ?? titles[section] ?? 'Broken Website Detector';
  }, [pathname]);

  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route element={<AdminShell />}>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/sites" element={<SitesPage />} />
        <Route path="/sites/:siteId" element={<SiteDetailPage />} />
        <Route path="/incidents" element={<IncidentsPage />} />
        <Route path="/incidents/:incidentId" element={<IncidentDetailPage />} />
        <Route path="/runs" element={<RunsPage />} />
        <Route path="/rules" element={<RulesPage />} />
        <Route path="/organization" element={<OrganizationPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Route>
    </Routes>
  );
}
