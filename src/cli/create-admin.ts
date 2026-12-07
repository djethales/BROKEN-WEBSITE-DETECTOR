import '../load-dotenv';
import { PrismaClient, MembershipRole, Prisma } from '@prisma/client';
import { hashPassword } from '../auth/password';
import { LEGACY_ORGANIZATION_ID } from '../tenancy/tenancy.constants';

async function main(): Promise<void> {
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Définissez BOOTSTRAP_ADMIN_EMAIL avec une adresse valide.');
  }
  if (!password || password.length < 12 || password.length > 128) {
    throw new Error('BOOTSTRAP_ADMIN_PASSWORD doit contenir entre 12 et 128 caractères.');
  }

  const prisma = new PrismaClient();
  try {
    const organization = await prisma.organization.findUnique({
      where: { id: LEGACY_ORGANIZATION_ID },
    });
    if (!organization) {
      throw new Error('Organisation de base introuvable. Appliquez d’abord les migrations.');
    }

    await prisma.$transaction(
      async (tx) => {
        const owner = await tx.membership.findFirst({
          where: { organizationId: organization.id, role: MembershipRole.OWNER },
          select: { id: true },
        });
        if (owner) {
          throw new Error('Un propriétaire existe déjà pour l’organisation de base.');
        }

        const existingUser = await tx.user.findUnique({ where: { email } });
        if (existingUser) {
          throw new Error('Cette adresse courriel est déjà utilisée.');
        }

        const user = await tx.user.create({
          data: { email, passwordHash: await hashPassword(password) },
        });
        await tx.membership.create({
          data: {
            organizationId: organization.id,
            userId: user.id,
            role: MembershipRole.OWNER,
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    console.log(`Compte propriétaire créé pour ${email}.`);
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Échec de création du compte propriétaire.');
  process.exitCode = 1;
});
