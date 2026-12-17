import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { ENV, type Env } from '../config/env';
import { MailService } from '../mail/mail.module';
import { PrismaService } from '../prisma/prisma.module';
import type { AuthenticatedUser } from './auth.types';
import type { MembershipRole } from '@prisma/client';
import { LEGACY_ORGANIZATION_ID } from '../tenancy/tenancy.constants';
import { hashPassword, INVALID_PASSWORD_HASH, verifyPassword } from './password';

function tokenDigest(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function ownsPlatform(
  memberships: Array<{ organizationId: string; role: MembershipRole }>,
): boolean {
  return memberships.some(
    (item) => item.organizationId === LEGACY_ORGANIZATION_ID && item.role === 'OWNER',
  );
}

const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
const PASSWORD_RESET_REQUEST_COOLDOWN_MS = 60 * 1000;

export interface LoginResult {
  token: string;
  expiresAt: Date;
  user: Omit<AuthenticatedUser, 'sessionId'>;
}

export interface UserOrganization {
  id: string;
  name: string;
  role: MembershipRole;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV)
    private readonly env: Pick<Env, 'AUTH_SESSION_TTL_HOURS' | 'DASHBOARD_BASE_URL'>,
    @Inject(MailService) private readonly mail: Pick<MailService, 'send'>,
  ) {}

  async login(email: string, password: string, organizationId?: string): Promise<LoginResult> {
    const user = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });
    const passwordMatches = await verifyPassword(
      password,
      user?.passwordHash ?? INVALID_PASSWORD_HASH,
    );
    if (!user || !user.isActive || !passwordMatches) {
      throw new UnauthorizedException('Adresse courriel ou mot de passe invalide.');
    }

    const memberships = await this.prisma.membership.findMany({
      where: { userId: user.id, organization: { isActive: true } },
      include: { organization: true },
    });
    if (memberships.length === 0) {
      throw new UnauthorizedException('Adresse courriel ou mot de passe invalide.');
    }

    const membership = organizationId
      ? memberships.find((item) => item.organizationId === organizationId)
      : memberships.length === 1
        ? memberships[0]
        : undefined;
    if (!membership) {
      if (organizationId) {
        throw new UnauthorizedException('Adresse courriel ou mot de passe invalide.');
      }
      throw new BadRequestException({
        message: 'Choisissez une organisation pour ouvrir une session.',
        organizations: memberships.map(({ organizationId: id, organization }) => ({
          id,
          name: organization.name,
        })),
      });
    }

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.env.AUTH_SESSION_TTL_HOURS * 60 * 60 * 1000);
    const session = await this.prisma.session.create({
      data: { membershipId: membership.id, tokenHash: tokenDigest(token), expiresAt },
    });

    return {
      token,
      expiresAt,
      user: {
        userId: user.id,
        email: user.email,
        membershipId: membership.id,
        organizationId: membership.organizationId,
        organizationName: membership.organization.name,
        role: membership.role,
        isPlatformOwner: ownsPlatform(memberships),
      },
    };
  }

  async authenticate(token: string): Promise<AuthenticatedUser | null> {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: tokenDigest(token) },
      include: {
        membership: {
          include: {
            user: {
              include: {
                memberships: {
                  where: { organizationId: LEGACY_ORGANIZATION_ID },
                  select: { organizationId: true, role: true },
                },
              },
            },
            organization: true,
          },
        },
      },
    });
    if (
      !session ||
      session.revokedAt ||
      session.expiresAt <= new Date() ||
      !session.membership.user.isActive ||
      !session.membership.organization.isActive
    ) {
      return null;
    }
    return {
      userId: session.membership.user.id,
      email: session.membership.user.email,
      membershipId: session.membership.id,
      organizationId: session.membership.organizationId,
      organizationName: session.membership.organization.name,
      role: session.membership.role,
      isPlatformOwner: ownsPlatform(session.membership.user.memberships),
      sessionId: session.id,
    };
  }

  async listOrganizations(user: AuthenticatedUser): Promise<UserOrganization[]> {
    const memberships = await this.prisma.membership.findMany({
      where: { userId: user.userId, organization: { isActive: true } },
      select: { role: true, organization: { select: { id: true, name: true } } },
      orderBy: [{ organization: { name: 'asc' } }, { id: 'asc' }],
    });
    return memberships.map(({ role, organization }) => ({ ...organization, role }));
  }

  /**
   * Rattache la session à une autre organisation de l'utilisateur. Le rôle
   * appliqué ensuite est celui qu'il possède dans cette organisation.
   */
  async switchOrganization(
    user: AuthenticatedUser,
    organizationId: string,
  ): Promise<LoginResult['user']> {
    const membership = await this.prisma.membership.findFirst({
      where: { userId: user.userId, organizationId, organization: { isActive: true } },
      include: { organization: { select: { name: true } } },
    });
    if (!membership) {
      throw new ForbiddenException('Vous n’avez pas accès à cette organisation.');
    }
    const updated = await this.prisma.session.updateMany({
      where: { id: user.sessionId, revokedAt: null },
      data: { membershipId: membership.id },
    });
    if (updated.count !== 1) {
      throw new UnauthorizedException('Session invalide ou expirée.');
    }
    return {
      userId: user.userId,
      email: user.email,
      membershipId: membership.id,
      organizationId: membership.organizationId,
      organizationName: membership.organization.name,
      role: membership.role,
      isPlatformOwner: user.isPlatformOwner,
    };
  }

  /** Vérifie l'identité avant une suppression. Un refus ne ferme pas la session. */
  async confirmPassword(user: AuthenticatedUser, password: string): Promise<void> {
    const account = await this.prisma.user.findUnique({
      where: { id: user.userId },
      select: { passwordHash: true },
    });
    if (!(await verifyPassword(password, account?.passwordHash ?? INVALID_PASSWORD_HASH))) {
      throw new ForbiddenException('Mot de passe incorrect.');
    }
  }

  async logout(token: string | undefined): Promise<void> {
    if (!token) {
      return;
    }
    await this.prisma.session.updateMany({
      where: { tokenHash: tokenDigest(token), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async requestPasswordReset(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });
    if (!user || !user.isActive) {
      return;
    }

    const now = new Date();
    const recentToken = await this.prisma.passwordResetToken.findUnique({
      where: { userId: user.id },
      select: { createdAt: true },
    });
    if (
      recentToken &&
      now.getTime() - recentToken.createdAt.getTime() < PASSWORD_RESET_REQUEST_COOLDOWN_MS
    ) {
      return;
    }

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now.getTime() + PASSWORD_RESET_TTL_MS);
    await this.prisma.passwordResetToken.upsert({
      where: { userId: user.id },
      create: { userId: user.id, tokenHash: tokenDigest(token), expiresAt },
      update: { tokenHash: tokenDigest(token), createdAt: now, expiresAt },
    });

    const resetUrl = new URL('/reset-password', this.env.DASHBOARD_BASE_URL);
    resetUrl.searchParams.set('token', token);
    await this.mail.send({
      to: [user.email],
      subject: 'Réinitialisation de votre mot de passe',
      text: [
        'Une demande de réinitialisation du mot de passe a été effectuée pour votre compte.',
        `Utilisez ce lien dans l’heure : ${resetUrl.toString()}`,
        'Si vous n’êtes pas à l’origine de cette demande, ignorez ce message.',
      ].join('\n\n'),
    });
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    const now = new Date();
    const tokenHash = tokenDigest(token);
    const resetToken = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: { select: { isActive: true } } },
    });
    if (!resetToken || resetToken.expiresAt <= now || !resetToken.user.isActive) {
      throw new BadRequestException('Le lien de réinitialisation est invalide ou expiré.');
    }

    const passwordHash = await hashPassword(newPassword);
    const consumed = await this.prisma.$transaction(async (transaction) => {
      const deleted = await transaction.passwordResetToken.deleteMany({
        where: { id: resetToken.id, tokenHash, expiresAt: { gt: now } },
      });
      if (deleted.count !== 1) {
        return false;
      }

      await transaction.user.update({
        where: { id: resetToken.userId },
        data: { passwordHash },
      });
      await transaction.session.updateMany({
        where: { membership: { userId: resetToken.userId }, revokedAt: null },
        data: { revokedAt: now },
      });
      return true;
    });
    if (!consumed) {
      throw new BadRequestException('Le lien de réinitialisation est invalide ou expiré.');
    }
  }
}
