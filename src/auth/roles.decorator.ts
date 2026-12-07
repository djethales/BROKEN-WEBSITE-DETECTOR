import { SetMetadata } from '@nestjs/common';
import type { MembershipRole } from '@prisma/client';

export const REQUIRED_ROLES_KEY = 'requiredRoles';
export const Roles = (...roles: MembershipRole[]) =>
  SetMetadata(REQUIRED_ROLES_KEY, roles);
