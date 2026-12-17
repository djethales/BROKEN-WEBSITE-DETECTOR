import { MembershipRole } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { LEGACY_ORGANIZATION_ID } from './tenancy.constants';

/**
 * L'adresse du propriétaire n'est montrée aux autres membres que dans
 * l'organisation par défaut.
 */
export function canSeeOwnerEmail(
  user: Pick<AuthenticatedUser, 'organizationId' | 'role'>,
): boolean {
  return user.role === MembershipRole.OWNER || user.organizationId === LEGACY_ORGANIZATION_ID;
}
