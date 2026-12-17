import type { MembershipRole } from '@prisma/client';
import type { Request } from 'express';

export interface AuthenticatedUser {
  userId: string;
  email: string;
  membershipId: string;
  organizationId: string;
  organizationName: string;
  role: MembershipRole;
  /** Propriétaire de l'organisation par défaut : accès aux paramètres généraux. */
  isPlatformOwner: boolean;
  sessionId: string;
}

export interface AuthenticatedRequest extends Request {
  auth?: AuthenticatedUser;
}
