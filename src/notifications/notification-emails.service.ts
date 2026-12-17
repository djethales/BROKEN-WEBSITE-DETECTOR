import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { ENV, type Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.module';
import { canSeeOwnerEmail } from '../tenancy/owner-privacy';
import { adminEmail, recipientsSelect } from './notification-recipients';

const MAX_EMAILS = 20;
/** Identifiant réservé à l'adresse du propriétaire, toujours première de la liste. */
export const ADMIN_EMAIL_ID = 'admin';
const emailSelect = { id: true, email: true, isActive: true } as const;

@Injectable()
export class NotificationEmailsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Pick<Env, 'ADMIN_ALERT_EMAIL'>,
  ) {}

  /** L'adresse du propriétaire vaut null pour qui ne doit pas la connaître. */
  async list(user: AuthenticatedUser) {
    const data = await this.load(user);
    return {
      data: data.map((item) =>
        item.isAdmin && !canSeeOwnerEmail(user) ? { ...item, email: null } : item,
      ),
    };
  }

  private async load(user: AuthenticatedUser) {
    const source = await this.prisma.organization.findUnique({
      where: { id: user.organizationId },
      select: recipientsSelect,
    });
    if (!source) {
      throw new NotFoundException('Organisation introuvable.');
    }
    return [
      {
        id: ADMIN_EMAIL_ID,
        email: adminEmail(source, this.env.ADMIN_ALERT_EMAIL),
        isActive: source.adminEmailEnabled,
        isAdmin: true,
      },
      ...source.notificationEmails.map((item) => ({ ...item, isAdmin: false })),
    ];
  }

  async add(user: AuthenticatedUser, email: string) {
    const data = await this.load(user);
    if (data.some((item) => item.email.toLowerCase() === email)) {
      throw new ConflictException('Cette adresse est déjà dans la liste.');
    }
    if (data.length > MAX_EMAILS) {
      throw new BadRequestException(
        `Une organisation peut avoir ${MAX_EMAILS} adresses supplémentaires au maximum.`,
      );
    }
    try {
      const created = await this.prisma.notificationEmail.create({
        data: { organizationId: user.organizationId, email },
        select: emailSelect,
      });
      return { ...created, isAdmin: false };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Cette adresse est déjà dans la liste.');
      }
      throw error;
    }
  }

  async setActive(user: AuthenticatedUser, id: string, isActive: boolean) {
    if (id === ADMIN_EMAIL_ID) {
      await this.prisma.organization.update({
        where: { id: user.organizationId },
        data: { adminEmailEnabled: isActive },
        select: { id: true },
      });
      return { id, isActive };
    }
    const { count } = await this.prisma.notificationEmail.updateMany({
      where: { id, organizationId: user.organizationId },
      data: { isActive },
    });
    if (count === 0) {
      throw new NotFoundException('Adresse introuvable.');
    }
    return { id, isActive };
  }

  async remove(user: AuthenticatedUser, id: string) {
    if (id === ADMIN_EMAIL_ID) {
      throw new BadRequestException(
        'L’adresse de l’administrateur ne peut pas être supprimée. Vous pouvez la désactiver.',
      );
    }
    const { count } = await this.prisma.notificationEmail.deleteMany({
      where: { id, organizationId: user.organizationId },
    });
    if (count === 0) {
      throw new NotFoundException('Adresse introuvable.');
    }
    return { deleted: true };
  }
}
