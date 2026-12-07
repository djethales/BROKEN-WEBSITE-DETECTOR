jest.mock('@nestjs/common', () => {
  class MockHttpException extends Error {}
  return {
    BadRequestException: MockHttpException,
    ForbiddenException: MockHttpException,
    Global: () => (target: object) => target,
    Inject: () => () => undefined,
    Injectable: () => (target: object) => target,
    Module: () => (target: object) => target,
    UnauthorizedException: MockHttpException,
  };
});

import { MembershipRole } from '@prisma/client';
import { UnauthorizedException } from '@nestjs/common';
import { AuthService } from '../src/auth/auth.service';
import { hashPassword } from '../src/auth/password';
import type { PrismaService } from '../src/prisma/prisma.module';

describe('AuthService', () => {
  it('creates a session only for an organization membership the user has', async () => {
    const user = {
      id: 'user-1',
      email: 'admin@example.test',
      passwordHash: await hashPassword('a-long-test-password'),
      isActive: true,
    };
    const membership = {
      id: 'membership-1',
      organizationId: 'org-a',
      role: MembershipRole.OWNER,
      organization: { name: 'Organisation A' },
    };
    const createSession = jest.fn().mockResolvedValue({ id: 'session-1' });
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      membership: { findMany: jest.fn().mockResolvedValue([membership]) },
      session: { create: createSession },
    } as unknown as PrismaService;
    const service = new AuthService(prisma, { AUTH_SESSION_TTL_HOURS: 12 });

    await expect(
      service.login('ADMIN@example.test', 'a-long-test-password', 'org-a'),
    ).resolves.toMatchObject({
      user: { organizationId: 'org-a', role: MembershipRole.OWNER },
    });
    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ membershipId: 'membership-1' }),
      }),
    );
    await expect(
      service.login('admin@example.test', 'a-long-test-password', 'org-b'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
