import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { ENV, type Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.module';
import type { AuthenticatedUser } from './auth.types';
import { INVALID_PASSWORD_HASH, verifyPassword } from './password';

function tokenDigest(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface LoginResult {
  token: string;
  expiresAt: Date;
  user: Omit<AuthenticatedUser, 'sessionId'>;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Pick<Env, 'AUTH_SESSION_TTL_HOURS'>,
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
      },
    };
  }

  async authenticate(token: string): Promise<AuthenticatedUser | null> {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: tokenDigest(token) },
      include: {
        membership: {
          include: { user: true, organization: true },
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
      sessionId: session.id,
    };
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
}
