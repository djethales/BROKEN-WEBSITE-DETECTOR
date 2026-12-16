import { MembershipRole, type Prisma } from '@prisma/client';

/** Données nécessaires pour connaître les destinataires d'une organisation. */
export const recipientsSelect = {
  adminEmailEnabled: true,
  memberships: {
    where: { role: MembershipRole.OWNER, user: { isActive: true } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 1,
    select: { user: { select: { email: true } } },
  },
  notificationEmails: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, email: true, isActive: true },
  },
} satisfies Prisma.OrganizationSelect;

export type RecipientsSource = Prisma.OrganizationGetPayload<{ select: typeof recipientsSelect }>;

/** Adresse du propriétaire ; ADMIN_ALERT_EMAIL ne sert que s'il n'y en a pas. */
export function adminEmail(source: RecipientsSource, fallback: string): string {
  return source.memberships[0]?.user.email ?? fallback;
}

export function activeRecipients(source: RecipientsSource, fallback: string): string[] {
  return [
    ...new Set([
      ...(source.adminEmailEnabled ? [adminEmail(source, fallback)] : []),
      ...source.notificationEmails.filter(({ isActive }) => isActive).map(({ email }) => email),
    ]),
  ];
}

/** Adresses désactivées : elles ne reçoivent rien, même citées dans un site. */
export function disabledRecipients(source: RecipientsSource, fallback: string): string[] {
  return [
    ...(source.adminEmailEnabled ? [] : [adminEmail(source, fallback)]),
    ...source.notificationEmails.filter(({ isActive }) => !isActive).map(({ email }) => email),
  ];
}
