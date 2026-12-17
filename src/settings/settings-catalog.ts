import type { Env } from '../config/env';

export type SettingType = 'text' | 'email' | 'url' | 'number' | 'select' | 'secret';

export interface SettingDefinition {
  key: keyof Env;
  group: string;
  label: string;
  type: SettingType;
  help?: string;
  options?: Array<{ value: string; label: string }>;
  min?: number;
  max?: number;
  /** Affiché seulement quand un autre réglage a l'une de ces valeurs. */
  showWhen?: { key: keyof Env; values: string[] };
}

const MAIL = 'Envoi des courriels';
const APPLICATION = 'Application';
const SOURCE = 'Source des sites';
const MONITORING = 'Surveillance';
const SECURITY = 'Limites de sécurité';

const onlySmtp: SettingDefinition['showWhen'] = { key: 'MAIL_PROVIDER', values: ['smtp'] };

const limit = (key: keyof Env, label: string, max = 10_000): SettingDefinition => ({
  key,
  group: SECURITY,
  label,
  type: 'number',
  min: 1,
  max,
});

/**
 * Réglages modifiables dans l'interface. N'y mettre que des valeurs relues à
 * chaque usage ou réappliquées par AppSettingsService.onChange. La base, Redis,
 * CORS_ORIGINS, TRUSTED_PROXIES et SETTINGS_SECRET restent dans .env.
 */
export const SETTINGS: SettingDefinition[] = [
  {
    key: 'MAIL_PROVIDER',
    group: MAIL,
    label: 'Mode d’envoi',
    type: 'select',
    options: [
      { value: 'smtp', label: 'Serveur SMTP' },
      { value: 'resend', label: 'Resend' },
      { value: 'brevo', label: 'Brevo' },
      { value: 'console', label: 'Journaux seulement (développement)' },
      { value: 'disabled', label: 'Aucun envoi' },
    ],
  },
  {
    key: 'MAIL_FROM',
    group: MAIL,
    label: 'Adresse d’expédition',
    type: 'email',
    help: 'Elle doit être autorisée par votre fournisseur.',
  },
  { key: 'SMTP_HOST', group: MAIL, label: 'Serveur SMTP', type: 'text', showWhen: onlySmtp },
  {
    key: 'SMTP_PORT',
    group: MAIL,
    label: 'Port',
    type: 'number',
    min: 1,
    max: 65_535,
    help: 'Le plus souvent 587 avec STARTTLS ou 465 avec TLS.',
    showWhen: onlySmtp,
  },
  {
    key: 'SMTP_SECURITY',
    group: MAIL,
    label: 'Chiffrement',
    type: 'select',
    options: [
      { value: 'starttls', label: 'STARTTLS' },
      { value: 'tls', label: 'TLS' },
      { value: 'none', label: 'Aucun (mot de passe envoyé en clair)' },
    ],
    showWhen: onlySmtp,
  },
  {
    key: 'SMTP_USER',
    group: MAIL,
    label: 'Identifiant SMTP',
    type: 'text',
    help: 'Laissez vide si le serveur n’en demande pas.',
    showWhen: onlySmtp,
  },
  {
    key: 'SMTP_PASSWORD',
    group: MAIL,
    label: 'Mot de passe SMTP',
    type: 'secret',
    showWhen: onlySmtp,
  },
  {
    key: 'MAIL_API_KEY',
    group: MAIL,
    label: 'Clé API',
    type: 'secret',
    showWhen: { key: 'MAIL_PROVIDER', values: ['resend', 'brevo'] },
  },
  {
    key: 'ADMIN_ALERT_EMAIL',
    group: MAIL,
    label: 'Adresse d’alerte de secours',
    type: 'email',
    help: 'Utilisée seulement pour une organisation sans propriétaire actif.',
  },
  {
    key: 'DASHBOARD_BASE_URL',
    group: APPLICATION,
    label: 'Adresse de l’application',
    type: 'url',
    help: 'Sert aux liens des courriels.',
  },
  {
    key: 'AUTH_SESSION_TTL_HOURS',
    group: APPLICATION,
    label: 'Durée d’une session (heures)',
    type: 'number',
    min: 1,
    max: 720,
    help: 'S’applique aux prochaines connexions.',
  },
  {
    key: 'SITES_ENDPOINT_URL',
    group: SOURCE,
    label: 'Adresse de la liste des sites',
    type: 'url',
    help: 'Attention : les sites synchronisés absents de la nouvelle liste seront désactivés.',
  },
  { key: 'SITES_ENDPOINT_TOKEN', group: SOURCE, label: 'Jeton d’accès à la liste', type: 'secret' },
  {
    key: 'SYNC_INTERVAL_CRON',
    group: SOURCE,
    label: 'Fréquence de synchronisation',
    type: 'select',
    options: [
      { value: '*/15 * * * *', label: 'Toutes les 15 minutes' },
      { value: '*/30 * * * *', label: 'Toutes les 30 minutes' },
      { value: '0 * * * *', label: 'Toutes les heures' },
      { value: '0 */6 * * *', label: 'Toutes les 6 heures' },
      { value: '0 0 * * *', label: 'Une fois par jour' },
    ],
  },
  {
    key: 'BATCH_INTERVAL_CRON',
    group: MONITORING,
    label: 'Passage du planificateur',
    type: 'select',
    help: 'Lance les contrôles dus et envoie les courriels groupés.',
    options: [
      { value: '* * * * *', label: 'Toutes les minutes' },
      { value: '*/2 * * * *', label: 'Toutes les 2 minutes' },
      { value: '*/5 * * * *', label: 'Toutes les 5 minutes' },
      { value: '*/10 * * * *', label: 'Toutes les 10 minutes' },
      { value: '*/15 * * * *', label: 'Toutes les 15 minutes' },
    ],
  },
  {
    key: 'CYCLE_STALE_MINUTES',
    group: MONITORING,
    label: 'Attente maximale avant un courriel groupé (minutes)',
    type: 'number',
    min: 1,
    max: 240,
  },
  {
    key: 'INSPECT_CONCURRENCY',
    group: MONITORING,
    label: 'Pages contrôlées en même temps',
    type: 'number',
    min: 1,
    max: 20,
    help: 'Une valeur élevée demande plus de mémoire au serveur.',
  },
  {
    key: 'INSPECT_TIMEOUT_MS',
    group: MONITORING,
    label: 'Temps maximal de chargement d’une page (millisecondes)',
    type: 'number',
    min: 5_000,
    max: 120_000,
  },
  {
    key: 'VIEWPORTS',
    group: MONITORING,
    label: 'Écrans simulés',
    type: 'select',
    options: [
      { value: 'desktop', label: 'Ordinateur' },
      { value: 'mobile', label: 'Mobile' },
      { value: 'desktop,mobile', label: 'Ordinateur et mobile' },
    ],
  },
  {
    key: 'VISIBLE_TEXT_MIN_LENGTH',
    group: MONITORING,
    label: 'Texte minimal d’une page non blanche (caractères)',
    type: 'number',
    min: 0,
    max: 10_000,
  },
  {
    key: 'UNKNOWN_THIRD_PARTY_POLICY',
    group: MONITORING,
    label: 'Erreur d’un service externe inconnu',
    type: 'select',
    options: [
      { value: 'ignore', label: 'Ignorer' },
      { value: 'doubtful', label: 'Marquer la page comme douteuse' },
    ],
  },
  {
    key: 'IGNORED_THIRD_PARTY_DOMAINS',
    group: MONITORING,
    label: 'Domaines externes ignorés',
    type: 'text',
    help: 'Séparés par des virgules.',
  },
  {
    key: 'MONITOR_USER_AGENT',
    group: MONITORING,
    label: 'Nom du robot (User-Agent)',
    type: 'text',
  },
  {
    key: 'MONITOR_TOKEN',
    group: MONITORING,
    label: 'Jeton envoyé aux sites surveillés',
    type: 'secret',
    help: 'En-tête x-monitor-token. Prévenez les sites qui l’utilisent avant de le changer.',
  },
  limit('RATE_LIMIT_AUTH_WINDOW_MINUTES', 'Période des limites de connexion (minutes)', 1_440),
  limit('RATE_LIMIT_LOGIN_FAILURES', 'Connexions ratées par adresse courriel', 100),
  limit('RATE_LIMIT_LOGIN_PER_IP', 'Connexions par adresse IP', 1_000),
  limit('RATE_LIMIT_PASSWORD_RESET_PER_IP', 'Réinitialisations par adresse IP', 100),
  limit('RATE_LIMIT_RUNS_PER_MINUTE', 'Contrôles manuels par minute et par organisation', 1_000),
  limit('RATE_LIMIT_IMPORTS_PER_MINUTE', 'Imports par minute et par organisation', 1_000),
  limit('RATE_LIMIT_WEBHOOK_PER_MINUTE', 'Appels du webhook par minute et par adresse IP'),
  // Plancher : une valeur trop basse bloquerait l'accès à cet écran.
  { ...limit('RATE_LIMIT_USER_PER_MINUTE', 'Requêtes par minute et par utilisateur'), min: 60 },
];

export const settingByKey = new Map<string, SettingDefinition>(
  SETTINGS.map((setting) => [setting.key, setting]),
);
