export interface OrganizationOption {
  id: string;
  name: string;
}

export type MembershipRole = 'OWNER' | 'ADMIN' | 'OPERATOR' | 'VIEWER';

export interface SessionUser {
  userId: string;
  email: string;
  membershipId: string;
  organizationId: string;
  organizationName: string;
  role: MembershipRole;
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

export interface Incident {
  id: string;
  type: string;
  openedAt: string;
  resolvedAt: string | null;
  site: { id: string; name: string };
  lastCheck: { reason: string | null; verdict: CheckVerdict | null } | null;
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

async function request<T>(path: string, method: HttpMethod, body?: object): Promise<T> {
  // Pour un envoi de fichier, le navigateur fixe lui-même le Content-Type.
  const isForm = body instanceof FormData;
  const response = await fetch(`/api/v1${path}`, {
    method,
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: isForm ? body : JSON.stringify(body) } : {}),
  });

  const text = await response.text();
  let payload: unknown;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      if (response.ok) {
        throw new Error('La réponse de l’API est illisible.');
      }
    }
  }

  if (!response.ok) {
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

  return payload as T;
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
  create: (input: SiteInput) => request<Site>('/sites', 'POST', input),
  update: (siteId: string, input: SiteInput) =>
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

export const incidentsApi = {
  listOpen: (pageSize: number) =>
    request<PageResult<Incident>>(
      withQuery('/incidents', { status: 'open', page: 1, pageSize }),
      'GET',
    ),
};

export const runsApi = {
  list: (pageSize: number) =>
    request<PageResult<ManualRun>>(
      withQuery('/runs', { page: 1, pageSize }),
      'GET',
    ),
};
