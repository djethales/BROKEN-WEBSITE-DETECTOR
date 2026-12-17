export interface OrganizationOption {
  id: string;
  name: string;
}

export type MembershipRole = 'OWNER' | 'ADMIN' | 'OPERATOR' | 'VIEWER';

export interface UserOrganization extends OrganizationOption {
  role: MembershipRole;
}

export interface SessionUser {
  userId: string;
  email: string;
  membershipId: string;
  organizationId: string;
  organizationName: string;
  role: MembershipRole;
  /** Propriétaire de l'organisation par défaut : accès aux paramètres généraux. */
  isPlatformOwner: boolean;
}

export type SiteState =
  | 'HEALTHY'
  | 'BROKEN'
  | 'DOUBTFUL'
  | 'BLOCKED'
  | 'MAINTENANCE'
  | 'UNKNOWN';

export type CheckVerdict = 'HEALTHY' | 'BROKEN' | 'DOUBTFUL' | 'BLOCKED';

export interface Site {
  id: string;
  name: string;
  url: string;
  clientName: string | null;
  monitoringEnabled: boolean;
  criticality: number;
  currentState: SiteState;
  stateReason: string | null;
  lastCheckedAt: string | null;
  nextCheckAt: string;
  updatedAt: string;
}

export interface SitePage {
  id: string;
  url: string;
  label: string | null;
  isPrimary: boolean;
  origin: 'SYNC' | 'MANUAL';
  monitoringEnabled: boolean;
  currentState: SiteState;
  stateReason: string | null;
  lastCheckedAt: string | null;
}

export interface SiteDetail extends Site {
  stateSince: string;
  alertEmails: string[];
  urls: SitePage[];
}

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface PageResult<T> {
  data: T[];
  pagination: Pagination;
}

export interface RecentCheck {
  id: string;
  startedAt: string;
  durationMs: number;
  verdict: CheckVerdict | null;
  reason: string | null;
  site: {
    id: string;
    name: string;
    currentState: SiteState;
  };
}

export type PageRef = Pick<SitePage, 'id' | 'url' | 'label'>;

export interface CheckSummary {
  id: string;
  startedAt: string;
  durationMs: number;
  viewport: string;
  verdict: CheckVerdict | null;
  incidentType: IncidentType | null;
  reason: string | null;
  site: { id: string; name: string };
  siteUrl: PageRef | null;
}

export interface CheckNavigation {
  viewport?: string;
  documentStatus?: number | null;
  finalUrl?: string | null;
  error?: string | null;
}

export interface CheckEntry {
  source: string;
  level: string;
  text: string;
  url?: string;
  status?: string;
  count: number;
}

export interface CheckDetail extends CheckSummary {
  navigation: CheckNavigation[] | CheckNavigation;
  entries: Array<{ viewport?: string; entries?: CheckEntry[] }>;
  matchedRules: Array<{ id: string; count: number }>;
}

export interface DashboardData {
  indicators: {
    trackedSites: number;
    brokenSites: number;
    openIncidents: number;
    completedChecks: number;
    runningRuns: number;
  };
  recentChecks: RecentCheck[];
}

export type IncidentType =
  | 'HTTP_ERROR'
  | 'UNREACHABLE'
  | 'CSS_FAILED'
  | 'JS_FAILED'
  | 'JS_ERROR'
  | 'BLANK_PAGE'
  | 'OTHER';

export interface IncidentPage {
  id: string;
  type: IncidentType;
  openedAt: string;
  resolvedAt: string | null;
  siteUrl: PageRef;
}

export interface Incident {
  id: string;
  type: IncidentType;
  openedAt: string;
  resolvedAt: string | null;
  site: { id: string; name: string };
  pages: IncidentPage[];
  firstCheck: IncidentCheck;
  lastCheck: IncidentCheck | null;
}

export interface IncidentCheck {
  id: string;
  startedAt: string;
  reason: string | null;
  verdict: CheckVerdict | null;
}

export type RuleSource = 'console' | 'pageerror' | 'network' | 'dom' | '*';
export type RuleVerdict = 'IGNORE' | 'DOUBTFUL' | 'BROKEN';
export type DomCheck = 'visibleTextTooShort' | 'stylesheetsDeclaredButEmpty';

export interface RuleConditions {
  description: string;
  source: RuleSource;
  resourceType?: string | null;
  urlMatch?: string | null;
  textMatch?: string | null;
  statusMatch?: string | null;
  firstPartyOnly?: boolean | null;
  minCount?: number | null;
  domCheck?: DomCheck | null;
  verdict: RuleVerdict;
  incidentType?: IncidentType | null;
}

export interface Rule extends RuleConditions {
  id: string;
  ruleId: string;
  isActive: boolean;
}

/** Règle par défaut : `id` est son identifiant, le même que `ruleId` d'une règle créée. */
export interface DefaultRule extends RuleConditions {
  id: string;
}

export interface Organization {
  id: string;
  /** L'organisation par défaut ne peut pas être supprimée. */
  isDefault?: boolean;
  name: string;
  slug: string;
  maxUrlsPerSite: number;
  maxSitesPerCycle: number;
  checkIntervalMinutes: number;
  recheckDelayMinutes: number;
  failureThreshold: number;
  emailNotificationsEnabled: boolean;
  webhookNotificationsEnabled: boolean;
}

export interface NotificationEmail {
  id: string;
  /** null : adresse du propriétaire, masquée. */
  email: string | null;
  isActive: boolean;
  /** Adresse du propriétaire : elle se désactive mais ne se supprime pas. */
  isAdmin: boolean;
}

export interface AppSetting {
  key: string;
  group: string;
  label: string;
  type: 'text' | 'email' | 'url' | 'number' | 'select' | 'secret';
  help?: string;
  options?: Array<{ value: string; label: string }>;
  min?: number;
  max?: number;
  showWhen?: { key: string; values: string[] };
  /** null pour un secret : sa valeur n'est jamais renvoyée. */
  value: string | null;
  defaultValue: string | null;
  isSet: boolean;
  /** Modifié dans l'interface, au lieu du fichier de configuration. */
  isCustom: boolean;
  isUnreadable: boolean;
}

export interface SettingsData {
  secretsAvailable: boolean;
  data: AppSetting[];
}

export interface WebhookToken {
  id: string;
  name: string;
  /** Quatre derniers caractères du jeton. */
  preview: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export type OrganizationSettings = Omit<Organization, 'id' | 'slug'>;

export interface Member {
  id: string;
  role: MembershipRole;
  createdAt: string;
  /** email vaut null pour un propriétaire dont l'adresse est masquée. */
  user: { id: string; email: string | null; isActive: boolean };
}

export type ManualRunStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED';

export interface ManualRun {
  id: string;
  kind: 'SITE' | 'BATCH';
  status: ManualRunStatus;
  siteIds: string[];
  totalSites: number;
  completedSites: number;
  failedSites: number;
  totalPages: number;
  completedPages: number;
  failedPages: number;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface SiteInput {
  name: string;
  url: string;
  clientName?: string | null;
  criticality?: number;
  monitoringEnabled?: boolean;
}

export interface SitePageInput {
  url: string;
  label?: string;
}

export interface FilePreview {
  format: 'CSV' | 'XLS' | 'XLSX';
  delimiter: string | null;
  sheets: string[];
  sheet: string | null;
  hasHeader: boolean;
  rowCount: number;
  columns: Array<{ index: number; name: string; samples: string[]; validUrls: number }>;
  suggested: { url: number | null; name: number | null; clientName: number | null };
}

export interface FileMapping {
  sheet?: string;
  hasHeader?: boolean;
  urlColumn: number;
  nameColumn?: number;
  clientNameColumn?: number;
  dryRun: boolean;
}

export interface ApiSource {
  url: string;
  headerName?: string;
  headerValue?: string;
}

export interface ApiPreview {
  roots: Array<{
    path: string;
    count: number;
    properties: Array<{ path: string; sample: string; validUrls: number }>;
  }>;
}

export interface ApiMapping extends ApiSource {
  rootPath: string;
  urlProperty: string;
  nameProperty?: string;
  clientNameProperty?: string;
  dryRun: boolean;
}

export interface ImportReport {
  dryRun: boolean;
  total: number;
  accepted: number;
  invalid: number;
  duplicates: number;
  existing: number;
  acceptedRows: Array<{ line: number; url: string; name: string; clientName: string | null }>;
  rejectedRows: Array<{
    line: number;
    value: string;
    code: 'INVALID' | 'DUPLICATE' | 'EXISTING';
    reason: string;
  }>;
}

export interface RuleImportReport {
  dryRun: boolean;
  sheets: string[];
  sheet: string | null;
  total: number;
  created: number;
  updated: number;
  acceptedRows: Array<{
    line: number;
    ruleId: string;
    description: string;
    action: 'CREATE' | 'UPDATE';
  }>;
  rejectedRows: ImportReport['rejectedRows'];
}

export class ApiError extends Error {
  readonly status: number;
  readonly organizations: OrganizationOption[];

  constructor(
    message: string,
    status: number,
    organizations: OrganizationOption[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.organizations = organizations;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function organizationOptions(value: unknown): OrganizationOption[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (item): item is OrganizationOption =>
      isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string',
  );
}

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

/** Envoie la requête ; une réponse en erreur devient une ApiError lisible. */
async function send(
  path: string,
  method: HttpMethod,
  body?: object,
  headers: Record<string, string> = {},
): Promise<Response> {
  // Pour un envoi de fichier, le navigateur fixe lui-même le Content-Type.
  const isForm = body instanceof FormData;
  const response = await fetch(`/api/v1${path}`, {
    method,
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      ...headers,
      ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: isForm ? body : JSON.stringify(body) } : {}),
  });

  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => undefined);
    const rawMessage = isRecord(payload) ? payload.message : undefined;
    const message =
      response.status === 413
        ? 'Les données envoyées sont trop volumineuses.'
        : Array.isArray(rawMessage)
          ? rawMessage.filter((item): item is string => typeof item === 'string').join(' ')
          : typeof rawMessage === 'string'
            ? rawMessage
            : `La requête a échoué (HTTP ${response.status}).`;
    const organizations = isRecord(payload)
      ? organizationOptions(payload.organizations)
      : [];
    throw new ApiError(message, response.status, organizations);
  }
  return response;
}

async function request<T>(
  path: string,
  method: HttpMethod,
  body?: object,
  headers: Record<string, string> = {},
): Promise<T> {
  const text = await (await send(path, method, body, headers)).text();
  if (!text) {
    return undefined as T;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error('La réponse de l’API est illisible.');
  }
}

function withQuery(
  path: string,
  values: Record<string, string | number | undefined>,
): string {
  const params = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => {
    if (value !== undefined && value !== '') {
      params.set(key, String(value));
    }
  });
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export const authApi = {
  login: (email: string, password: string, organizationId?: string) =>
    request<{ user: SessionUser; expiresAt: string }>('/auth/login', 'POST', {
      email,
      password,
      ...(organizationId ? { organizationId } : {}),
    }),
  forgotPassword: (email: string) =>
    request<{ message: string }>('/auth/forgot-password', 'POST', { email }),
  resetPassword: (token: string, newPassword: string) =>
    request<{ message: string }>('/auth/reset-password', 'POST', { token, newPassword }),
  currentUser: () => request<SessionUser>('/auth/me', 'GET'),
  organizations: () => request<{ data: UserOrganization[] }>('/auth/organizations', 'GET'),
  switchOrganization: (organizationId: string) =>
    request<SessionUser>('/auth/switch-organization', 'POST', { organizationId }),
  logout: () => request<{ ok: true }>('/auth/logout', 'POST', {}),
};

export const dashboardApi = {
  get: () => request<DashboardData>('/dashboard', 'GET'),
};

export const sitesApi = {
  list: (query: {
    page: number;
    pageSize: number;
    q?: string;
    state?: SiteState;
    monitoringEnabled?: string;
  }) => request<PageResult<Site>>(withQuery('/sites', query), 'GET'),
  get: (siteId: string) =>
    request<SiteDetail>(`/sites/${encodeURIComponent(siteId)}`, 'GET'),
  checks: (
    siteId: string,
    query: { page: number; pageSize: number; verdict?: CheckVerdict | '' },
  ) =>
    request<PageResult<CheckSummary>>(
      withQuery(`/sites/${encodeURIComponent(siteId)}/checks`, query),
      'GET',
    ),
  addPage: (siteId: string, input: SitePageInput) =>
    request<SitePage>(`/sites/${encodeURIComponent(siteId)}/urls`, 'POST', input),
  setPageMonitoring: (siteId: string, pageId: string, monitoringEnabled: boolean) =>
    request<SitePage>(
      `/sites/${encodeURIComponent(siteId)}/urls/${encodeURIComponent(pageId)}`,
      'PATCH',
      { monitoringEnabled },
    ),
  create: (input: SiteInput & { urls?: SitePageInput[] }) => request<Site>('/sites', 'POST', input),
  update: (siteId: string, input: Partial<SiteInput>) =>
    request<Site>(`/sites/${encodeURIComponent(siteId)}`, 'PATCH', input),
  deactivate: (siteId: string) =>
    request<Site>(`/sites/${encodeURIComponent(siteId)}`, 'DELETE'),
};

function tableForm(
  file: File,
  values: Record<string, string | number | boolean | undefined>,
): FormData {
  const form = new FormData();
  Object.entries(values).forEach(([key, value]) => {
    if (value !== undefined) {
      form.set(key, String(value));
    }
  });
  form.set('file', file);
  return form;
}

export const importsApi = {
  previewFile: (file: File, options: { sheet?: string; hasHeader?: boolean }) =>
    request<FilePreview>('/sites/import/file/preview', 'POST', tableForm(file, options)),
  importFile: (file: File, mapping: FileMapping) =>
    request<ImportReport>('/sites/import/file', 'POST', tableForm(file, { ...mapping })),
  previewApi: (source: ApiSource) =>
    request<ApiPreview>('/sites/import/api/preview', 'POST', source),
  importApi: (mapping: ApiMapping) =>
    request<ImportReport>('/sites/import/api', 'POST', mapping),
};

export const checksApi = {
  get: (checkId: string) =>
    request<CheckDetail>(`/checks/${encodeURIComponent(checkId)}`, 'GET'),
};

export const rulesApi = {
  list: (query: { page: number; pageSize: number }) =>
    request<PageResult<Rule>>(withQuery('/rules', query), 'GET'),
  /** Toutes les règles de l'organisation, par pages de 100. */
  listAll: async (): Promise<Rule[]> => {
    const rules: Rule[] = [];
    for (let page = 1; ; page += 1) {
      const result = await rulesApi.list({ page, pageSize: 100 });
      rules.push(...result.data);
      if (page >= result.pagination.totalPages) {
        return rules;
      }
    }
  },
  importFile: (
    file: File,
    options: { sheet?: string; updateExisting: boolean; dryRun: boolean },
  ) => request<RuleImportReport>('/rules/import', 'POST', tableForm(file, options)),
  defaults: () => request<{ data: DefaultRule[] }>('/default-rules', 'GET'),
  create: (input: RuleConditions & { ruleId: string; isActive: boolean }) =>
    request<Rule>('/rules', 'POST', input),
  update: (id: string, input: Partial<RuleConditions> & { isActive?: boolean }) =>
    request<Rule>(`/rules/${encodeURIComponent(id)}`, 'PATCH', input),
  remove: (id: string) =>
    request<{ deleted: true }>(`/rules/${encodeURIComponent(id)}`, 'DELETE'),
};

export const organizationApi = {
  /** Le fichier est préparé par l'API depuis la base, au moment de la demande. */
  exportChecks: async (): Promise<Blob> =>
    (await send('/organization/notifications.csv', 'GET', undefined, { Accept: 'text/csv' })).blob(),
  get: () => request<Organization>('/organization', 'GET'),
  update: (input: Partial<OrganizationSettings>) => request<Organization>('/organization', 'PATCH', input),
  create: (input: { name: string; slug: string }) =>
    request<Organization>('/organizations', 'POST', input),
};

/** Suppressions définitives. L'organisation affichée est vérifiée par l'API. */
export const deletionApi = {
  deleteSite: (siteId: string) =>
    request<unknown>(`/sites/${encodeURIComponent(siteId)}/permanent`, 'DELETE'),
  clearSiteHistory: (siteId: string) =>
    request<unknown>(`/sites/${encodeURIComponent(siteId)}/history`, 'DELETE'),
  clearSites: (organizationId: string) =>
    request<unknown>('/organization/clear-sites', 'POST', { organizationId }),
  clearHistory: (organizationId: string) =>
    request<unknown>('/organization/clear-history', 'POST', { organizationId }),
  resetOrganization: (organizationId: string, password: string) =>
    request<unknown>('/organization/reset', 'POST', { organizationId, password }),
  /** Renvoie l'organisation dans laquelle la session continue. */
  deleteOrganization: (organizationId: string, password: string) =>
    request<{ organizationId: string }>('/organization/delete', 'POST', {
      organizationId,
      password,
    }),
};

export const settingsApi = {
  get: () => request<SettingsData>('/settings', 'GET'),
  update: (values: Record<string, string | null>) =>
    request<SettingsData>('/settings', 'PATCH', { values }),
  testMail: () => request<{ sentTo: string }>('/settings/test-mail', 'POST', {}),
};

export const notificationEmailsApi = {
  list: () => request<{ data: NotificationEmail[] }>('/organization/notification-emails', 'GET'),
  add: (email: string) =>
    request<NotificationEmail>('/organization/notification-emails', 'POST', { email }),
  setActive: (id: string, isActive: boolean) =>
    request<{ id: string; isActive: boolean }>(
      `/organization/notification-emails/${encodeURIComponent(id)}`,
      'PATCH',
      { isActive },
    ),
  remove: (id: string) =>
    request<{ deleted: true }>(
      `/organization/notification-emails/${encodeURIComponent(id)}`,
      'DELETE',
    ),
};

export const webhookTokensApi = {
  list: () => request<{ data: WebhookToken[] }>('/organization/webhook-tokens', 'GET'),
  create: (name: string) =>
    request<WebhookToken & { token: string }>('/organization/webhook-tokens', 'POST', { name }),
  remove: (id: string) =>
    request<{ deleted: true }>(
      `/organization/webhook-tokens/${encodeURIComponent(id)}`,
      'DELETE',
    ),
};

export const membersApi = {
  list: (query: { page: number; pageSize: number }) =>
    request<PageResult<Member>>(withQuery('/members', query), 'GET'),
  add: (input: { email: string; password?: string; role: MembershipRole }) =>
    request<Member>('/members', 'POST', input),
  updateRole: (id: string, role: MembershipRole) =>
    request<Member>(`/members/${encodeURIComponent(id)}`, 'PATCH', { role }),
  remove: (id: string) =>
    request<{ deleted: true }>(`/members/${encodeURIComponent(id)}`, 'DELETE'),
};

export const incidentsApi = {
  list: (query: {
    page: number;
    pageSize: number;
    status?: string;
    type?: string;
    siteId?: string;
  }) => request<PageResult<Incident>>(withQuery('/incidents', query), 'GET'),
  get: (id: string) => request<Incident>(`/incidents/${encodeURIComponent(id)}`, 'GET'),
  resolve: (id: string) =>
    request<Incident>(`/incidents/${encodeURIComponent(id)}/resolve`, 'POST'),
  listOpen: (pageSize: number) =>
    request<PageResult<Incident>>(
      withQuery('/incidents', { status: 'open', page: 1, pageSize }),
      'GET',
    ),
};

export const runsApi = {
  get: (id: string) => request<ManualRun>(`/runs/${encodeURIComponent(id)}`, 'GET'),
  search: (query: { page: number; pageSize: number; status?: string }) =>
    request<PageResult<ManualRun>>(withQuery('/runs', query), 'GET'),
  launch: (siteIds: string[], idempotencyKey: string) =>
    request<{ run: ManualRun; alreadyInProgress: boolean }>(
      siteIds.length === 1 ? '/runs/site' : '/runs/batch',
      'POST',
      siteIds.length === 1 ? { siteId: siteIds[0] } : { siteIds },
      { 'Idempotency-Key': idempotencyKey },
    ),
  list: (pageSize: number) =>
    request<PageResult<ManualRun>>(
      withQuery('/runs', { page: 1, pageSize }),
      'GET',
    ),
};
