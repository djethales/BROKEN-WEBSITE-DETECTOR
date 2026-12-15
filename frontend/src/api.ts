export interface OrganizationOption {
  id: string;
  name: string;
}

export interface SessionUser {
  userId: string;
  email: string;
  membershipId: string;
  organizationId: string;
  organizationName: string;
  role: 'OWNER' | 'ADMIN' | 'OPERATOR' | 'VIEWER';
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

async function request<T>(
  path: string,
  method: 'GET' | 'POST',
  body?: Record<string, unknown>,
): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    method,
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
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
    const message = Array.isArray(rawMessage)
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
