jest.mock('@nestjs/common', () => {
  class MockHttpException extends Error {}
  return {
    CanActivate: class {},
    ForbiddenException: MockHttpException,
    Global: () => (target: object) => target,
    Inject: () => () => undefined,
    Injectable: () => (target: object) => target,
    Module: () => (target: object) => target,
    SetMetadata: () => () => undefined,
    UnauthorizedException: MockHttpException,
  };
});

jest.mock('@nestjs/core', () => ({
  Reflector: class {},
}));

import { ExecutionContext } from '@nestjs/common';
import { ForbiddenException } from '@nestjs/common';
import { AuthGuard } from '../src/auth/auth.guard';
import type { AuthService } from '../src/auth/auth.service';
import type { AuthenticatedRequest } from '../src/auth/auth.types';
import { RolesGuard } from '../src/auth/roles.guard';
import type { Reflector } from '@nestjs/core';
import { MembershipRole } from '@prisma/client';

describe('tenant authorization guards', () => {
  it('uses the organization in the validated session, not a request-supplied tenant id', async () => {
    const request = {
      headers: {
        origin: 'http://localhost:5173',
        cookie: 'monitor_session=session-token',
        'x-organization-id': 'org-b',
      },
    } as unknown as AuthenticatedRequest;
    const authenticated = {
      userId: 'user-1',
      email: 'user@example.test',
      membershipId: 'membership-a',
      organizationId: 'org-a',
      organizationName: 'Organisation A',
      role: MembershipRole.OWNER,
      sessionId: 'session-1',
    };
    const context = {
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) };
    const auth = { authenticate: jest.fn().mockResolvedValue(authenticated) };
    const guard = new AuthGuard(
      reflector as unknown as Reflector,
      auth as unknown as AuthService,
      { CORS_ORIGINS: 'http://localhost:5173' },
    );

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.auth?.organizationId).toBe('org-a');
    expect(auth.authenticate).toHaveBeenCalledWith('session-token');
  });

  it('rejects a user without a role required by an endpoint', () => {
    const request = {
      auth: {
        userId: 'user-1',
        email: 'user@example.test',
        membershipId: 'membership-1',
        organizationId: 'org-a',
        organizationName: 'Organisation A',
        role: MembershipRole.VIEWER,
        sessionId: 'session-1',
      },
    };
    const context = {
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue([MembershipRole.OWNER]),
    };
    const guard = new RolesGuard(reflector as unknown as Reflector);

    expect(() => guard.canActivate(context)).toThrow('Rôle insuffisant');
  });

  it('rejects a browser origin that is not explicitly allowed', async () => {
    const request = {
      headers: { origin: 'https://untrusted.example', cookie: 'monitor_session=session-token' },
    } as unknown as AuthenticatedRequest;
    const context = {
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    const auth = { authenticate: jest.fn() };
    const guard = new AuthGuard(
      { getAllAndOverride: jest.fn().mockReturnValue(false) } as unknown as Reflector,
      auth as unknown as AuthService,
      { CORS_ORIGINS: 'http://localhost:5173' },
    );

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
    expect(auth.authenticate).not.toHaveBeenCalled();
  });
});
