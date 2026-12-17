import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';

/** Réservé au propriétaire de l'organisation par défaut, où qu'il se trouve. */
@Injectable()
export class PlatformOwnerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (!context.switchToHttp().getRequest<AuthenticatedRequest>().auth?.isPlatformOwner) {
      throw new ForbiddenException('Réservé au propriétaire de l’application.');
    }
    return true;
  }
}
