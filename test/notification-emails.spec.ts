jest.mock('@nestjs/common', () => ({
  BadRequestException: class extends Error {},
  ConflictException: class extends Error {},
  NotFoundException: class extends Error {},
  Inject: () => () => undefined,
  Injectable: () => (target: object) => target,
}));
jest.mock('@nestjs/swagger', () => ({ ApiProperty: () => () => undefined }));
jest.mock('../src/prisma/prisma.module', () => ({ PrismaService: class {} }));

import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { AuthenticatedUser } from '../src/auth/auth.types';
import { AddNotificationEmailDto } from '../src/notifications/notification-emails.dto';
import { NotificationEmailsService } from '../src/notifications/notification-emails.service';

const user = { organizationId: 'org-a', role: 'OWNER' } as AuthenticatedUser;

function setup(extra: Array<{ id: string; email: string; isActive: boolean }> = []) {
  const prisma = {
    organization: {
      findUnique: jest.fn().mockResolvedValue({
        adminEmailEnabled: true,
        memberships: [{ user: { email: 'chef@exemple.test' } }],
        notificationEmails: extra,
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    notificationEmail: {
      create: jest.fn(async ({ data }) => ({ id: 'e9', email: data.email, isActive: true })),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const service = new NotificationEmailsService(prisma as never, {
    ADMIN_ALERT_EMAIL: 'secours@exemple.test',
  });
  return { prisma, service };
}

describe('NotificationEmailsService', () => {
  it('lists the owner address first', async () => {
    const { service } = setup([{ id: 'e1', email: 'equipe@exemple.test', isActive: false }]);
    await expect(service.list(user)).resolves.toEqual({
      data: [
        { id: 'admin', email: 'chef@exemple.test', isActive: true, isAdmin: true },
        { id: 'e1', email: 'equipe@exemple.test', isActive: false, isAdmin: false },
      ],
    });
  });

  it('hides the owner address from admins outside the default organization', async () => {
    const { service } = setup();
    const email = async (organizationId: string) =>
      (await service.list({ organizationId, role: 'ADMIN' } as AuthenticatedUser)).data[0].email;
    await expect(email('org-a')).resolves.toBeNull();
    await expect(email('legacy-default')).resolves.toBe('chef@exemple.test');
  });

  it('disables the owner address but never deletes it', async () => {
    const { prisma, service } = setup();
    await service.setActive(user, 'admin', false);
    expect(prisma.organization.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'org-a' }, data: { adminEmailEnabled: false } }),
    );
    await expect(service.remove(user, 'admin')).rejects.toThrow('ne peut pas être supprimée');
    expect(prisma.notificationEmail.deleteMany).not.toHaveBeenCalled();
  });

  it('adds an address once and up to the limit', async () => {
    const { prisma, service } = setup();
    await service.add(user, 'equipe@exemple.test');
    expect(prisma.notificationEmail.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: { organizationId: 'org-a', email: 'equipe@exemple.test' } }),
    );
    await expect(service.add(user, 'chef@exemple.test')).rejects.toThrow('déjà dans la liste');
    const full = setup(
      Array.from({ length: 20 }, (_, i) => ({ id: `e${i}`, email: `p${i}@a.test`, isActive: true })),
    );
    await expect(full.service.add(user, 'trop@a.test')).rejects.toThrow('au maximum');
  });

  it('changes and deletes only addresses of the organization', async () => {
    const { prisma, service } = setup();
    await service.setActive(user, 'e1', false);
    await service.remove(user, 'e1');
    const where = { id: 'e1', organizationId: 'org-a' };
    expect(prisma.notificationEmail.updateMany).toHaveBeenCalledWith({
      where,
      data: { isActive: false },
    });
    expect(prisma.notificationEmail.deleteMany).toHaveBeenCalledWith({ where });
    prisma.notificationEmail.updateMany.mockResolvedValue({ count: 0 });
    prisma.notificationEmail.deleteMany.mockResolvedValue({ count: 0 });
    await expect(service.setActive(user, 'b1', true)).rejects.toThrow('introuvable');
    await expect(service.remove(user, 'b1')).rejects.toThrow('introuvable');
  });

  it('normalizes and validates the address', async () => {
    const good = plainToInstance(AddNotificationEmailDto, { email: ' Equipe@Exemple.test ' });
    expect(await validate(good)).toHaveLength(0);
    expect(good.email).toBe('equipe@exemple.test');
    expect(await validate(plainToInstance(AddNotificationEmailDto, { email: 'faux' }))).toHaveLength(1);
  });
});
