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
import { hashPassword, verifyPassword } from '../src/auth/password';
import type { PrismaService } from '../src/prisma/prisma.module';
import type { OutboundMail } from '../src/mail/mail.module';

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
    const mail = { send: jest.fn() };
    const service = new AuthService(
      prisma,
      { AUTH_SESSION_TTL_HOURS: 12, DASHBOARD_BASE_URL: 'http://localhost:5173' },
      mail,
    );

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

  it('switches the session only to an active organization the user belongs to', async () => {
    const current = {
      userId: 'user-1',
      email: 'admin@example.test',
      membershipId: 'membership-1',
      organizationId: 'org-a',
      organizationName: 'Organisation A',
      role: MembershipRole.OWNER,
      isPlatformOwner: true,
      sessionId: 'session-1',
    };
    const findFirst = jest.fn().mockResolvedValue({
      id: 'membership-2',
      organizationId: 'org-b',
      role: MembershipRole.ADMIN,
      organization: { name: 'Organisation B' },
    });
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const service = new AuthService(
      { membership: { findFirst }, session: { updateMany } } as unknown as PrismaService,
      { AUTH_SESSION_TTL_HOURS: 12, DASHBOARD_BASE_URL: 'http://localhost:5173' },
      { send: jest.fn() },
    );

    await expect(service.switchOrganization(current, 'org-b')).resolves.toEqual({
      userId: 'user-1',
      email: 'admin@example.test',
      membershipId: 'membership-2',
      organizationId: 'org-b',
      organizationName: 'Organisation B',
      role: MembershipRole.ADMIN,
      isPlatformOwner: true,
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-1', organizationId: 'org-b', organization: { isActive: true } },
      }),
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'session-1', revokedAt: null },
      data: { membershipId: 'membership-2' },
    });

    findFirst.mockResolvedValue(null);
    await expect(service.switchOrganization(current, 'org-c')).rejects.toThrow('pas accès');
    expect(updateMany).toHaveBeenCalledTimes(1);

    findFirst.mockResolvedValue({ id: 'membership-2', organization: { name: 'B' } });
    updateMany.mockResolvedValue({ count: 0 });
    await expect(service.switchOrganization(current, 'org-b')).rejects.toThrow('Session invalide');
  });

  it('does not disclose or email a password reset for an unknown account', async () => {
    const findUser = jest.fn().mockResolvedValue(null);
    const prisma = {
      user: { findUnique: findUser },
      passwordResetToken: { findUnique: jest.fn(), upsert: jest.fn() },
    } as unknown as PrismaService;
    const mail = { send: jest.fn() };
    const service = new AuthService(
      prisma,
      { AUTH_SESSION_TTL_HOURS: 12, DASHBOARD_BASE_URL: 'http://localhost:5173' },
      mail,
    );

    await expect(service.requestPasswordReset('UNKNOWN@example.test')).resolves.toBeUndefined();
    expect(findUser).toHaveBeenCalledWith({ where: { email: 'unknown@example.test' } });
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('stores only a token digest and emails a reset link for an existing account', async () => {
    const user = { id: 'user-1', email: 'admin@example.test', isActive: true };
    const upsert = jest.fn().mockResolvedValue({});
    const mail = { send: jest.fn(async (_message: OutboundMail) => undefined) };
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      passwordResetToken: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert,
      },
    } as unknown as PrismaService;
    const service = new AuthService(
      prisma,
      { AUTH_SESSION_TTL_HOURS: 12, DASHBOARD_BASE_URL: 'http://localhost:5173' },
      mail,
    );

    await service.requestPasswordReset(user.email);

    const savedHash = upsert.mock.calls[0][0].create.tokenHash;
    const expiresAt = upsert.mock.calls[0][0].create.expiresAt;
    const emailText = mail.send.mock.calls[0][0].text;
    const resetLink = emailText.match(/https?:\/\/\S+/)?.[0];
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now() + 59 * 60 * 1000);
    expect(expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 60 * 60 * 1000);
    expect(resetLink).toBeDefined();
    const token = new URL(resetLink!).searchParams.get('token');
    expect(token).toBeTruthy();
    expect(savedHash).not.toBe(token);
    expect(savedHash).toMatch(/^[a-f0-9]{64}$/);
    expect(mail.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: [user.email],
        text: expect.stringContaining('/reset-password?token='),
      }),
    );
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: user.id },
        create: expect.objectContaining({ userId: user.id }),
      }),
    );
  });

  it('does not send repeated reset emails during the cooldown', async () => {
    const user = { id: 'user-1', email: 'admin@example.test', isActive: true };
    const mail = { send: jest.fn() };
    const upsert = jest.fn();
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      passwordResetToken: {
        findUnique: jest.fn().mockResolvedValue({ createdAt: new Date() }),
        upsert,
      },
    } as unknown as PrismaService;
    const service = new AuthService(
      prisma,
      { AUTH_SESSION_TTL_HOURS: 12, DASHBOARD_BASE_URL: 'http://localhost:5173' },
      mail,
    );

    await service.requestPasswordReset(user.email);

    expect(upsert).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('changes the password once and revokes existing sessions when a valid token is used', async () => {
    const resetToken = {
      id: 'reset-1',
      userId: 'user-1',
      expiresAt: new Date(Date.now() + 60_000),
      user: { isActive: true },
    };
    const findToken = jest.fn().mockResolvedValueOnce(resetToken).mockResolvedValueOnce(null);
    const tokenDelete = jest.fn().mockResolvedValue({ count: 1 });
    const userUpdate = jest.fn(async (input: { data: { passwordHash: string } }) => input);
    const sessionUpdate = jest.fn().mockResolvedValue({ count: 1 });
    const transaction = {
      passwordResetToken: { deleteMany: tokenDelete },
      user: { update: userUpdate },
      session: { updateMany: sessionUpdate },
    };
    const runTransaction = jest.fn(
      async (callback: (tx: typeof transaction) => Promise<boolean>) => callback(transaction),
    );
    const prisma = {
      passwordResetToken: { findUnique: findToken },
      $transaction: runTransaction,
    } as unknown as PrismaService;
    const service = new AuthService(
      prisma,
      { AUTH_SESSION_TTL_HOURS: 12, DASHBOARD_BASE_URL: 'http://localhost:5173' },
      { send: jest.fn() },
    );

    await service.resetPassword('single-use-token-value', 'New secure password 123!');

    expect(userUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { passwordHash: expect.any(String) } }),
    );
    const savedPasswordHash = userUpdate.mock.calls[0][0].data.passwordHash;
    await expect(verifyPassword('New secure password 123!', savedPasswordHash)).resolves.toBe(true);
    expect(sessionUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { membership: { userId: resetToken.userId }, revokedAt: null },
      }),
    );
    expect(tokenDelete).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: resetToken.id, expiresAt: expect.any(Object) }),
      }),
    );
    await expect(
      service.resetPassword('single-use-token-value', 'New secure password 123!'),
    ).rejects.toThrow('invalide ou expiré');
    expect(userUpdate).toHaveBeenCalledTimes(1);
  });

  it('rejects an expired reset token before updating the password', async () => {
    const prisma = {
      passwordResetToken: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'expired-reset',
          userId: 'user-1',
          expiresAt: new Date(Date.now() - 1_000),
          user: { isActive: true },
        }),
      },
      $transaction: jest.fn(),
    } as unknown as PrismaService;
    const service = new AuthService(
      prisma,
      { AUTH_SESSION_TTL_HOURS: 12, DASHBOARD_BASE_URL: 'http://localhost:5173' },
      { send: jest.fn() },
    );

    await expect(
      service.resetPassword('expired-token-value', 'New secure password 123!'),
    ).rejects.toThrow('invalide ou expiré');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
