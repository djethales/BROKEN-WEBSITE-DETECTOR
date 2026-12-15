import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { clientNetwork } from './client-ip';
import { RATE_LIMIT_KEY, type RouteRateLimit } from './rate-limit.decorator';
import { RateLimitService } from './rate-limit.service';

/** S'exécute après AuthGuard et RolesGuard : un refus de rôle n'entame pas le quota. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: RateLimitService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<AuthenticatedRequest>();
    const response = http.getResponse<Response>();
    const routeLimit = this.reflector.getAllAndOverride<RouteRateLimit | undefined>(
      RATE_LIMIT_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (request.auth) {
      await this.limiter.enforce('user', request.auth.userId, response);
    }
    if (routeLimit) {
      const identity =
        // Route avec session : quota partagé par l'organisation. Route publique : par IP.
        request.auth ? request.auth.organizationId : clientNetwork(request.ip);
      await this.limiter.enforce(routeLimit, identity, response);
    }
    return true;
  }
}
