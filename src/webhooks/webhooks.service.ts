import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.module';

const MAX_TOKENS = 10;
const tokenSelect = {
  id: true,
  name: true,
  preview: true,
  createdAt: true,
  lastUsedAt: true,
} as const;

function digest(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class WebhooksService {
  constructor(private readonly prisma: PrismaService) {}

  async listTokens(user: AuthenticatedUser) {
    const data = await this.prisma.webhookToken.findMany({
      where: { organizationId: user.organizationId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: tokenSelect,
    });
    return { data };
  }

  /** Le jeton complet n'est renvoyé qu'ici : seule son empreinte est enregistrée. */
  async createToken(user: AuthenticatedUser, name: string) {
    const { organizationId } = user;
    if ((await this.prisma.webhookToken.count({ where: { organizationId } })) >= MAX_TOKENS) {
      throw new BadRequestException(
        `Une organisation peut avoir ${MAX_TOKENS} jetons au maximum. Supprimez-en un d’abord.`,
      );
    }
    const token = `bwd_${randomBytes(32).toString('base64url')}`;
    const created = await this.prisma.webhookToken.create({
      data: { organizationId, name, tokenHash: digest(token), preview: token.slice(-4) },
      select: tokenSelect,
    });
    return { ...created, token };
  }

  async deleteToken(user: AuthenticatedUser, id: string) {
    const { count } = await this.prisma.webhookToken.deleteMany({
      where: { id, organizationId: user.organizationId },
    });
    if (count === 0) {
      throw new NotFoundException('Jeton introuvable.');
    }
    return { deleted: true };
  }

  /** L'organisation vient uniquement du jeton. */
  async recentNotifications(authorization: string | undefined, limit: number) {
    const token = /^Bearer (\S{1,200})$/i.exec(authorization ?? '')?.[1];
    const found = token
      ? await this.prisma.webhookToken.findUnique({
          where: { tokenHash: digest(token) },
          select: {
            id: true,
            organization: {
              select: { id: true, name: true, isActive: true, webhookNotificationsEnabled: true },
            },
          },
        })
      : null;
    if (!found?.organization.isActive) {
      throw new UnauthorizedException('Jeton absent ou invalide.');
    }
    const { id: organizationId, name, webhookNotificationsEnabled } = found.organization;
    if (!webhookNotificationsEnabled) {
      throw new ForbiddenException(
        'Les notifications par webhook sont désactivées pour cette organisation.',
      );
    }
    const cycles = await this.prisma.notificationCycle.findMany({
      where: { organizationId, finishedAt: { not: null } },
      orderBy: [{ finishedAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: { id: true, startedAt: true, finishedAt: true, sites: true },
    });
    await this.prisma.webhookToken.updateMany({
      where: { id: found.id },
      data: { lastUsedAt: new Date() },
    });
    return { organization: { id: organizationId, name }, cycles };
  }
}
