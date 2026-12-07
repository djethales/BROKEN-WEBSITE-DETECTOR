import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Inject } from '@nestjs/common';
import { ENV, type Env } from '../config/env';
import { AuthService } from './auth.service';
import { IS_PUBLIC_KEY } from './public.decorator';
import type { AuthenticatedRequest } from './auth.types';

export const SESSION_COOKIE_NAME = 'monitor_session';

function cookieValue(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) {
    return undefined;
  }
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0 || part.slice(0, separator).trim() !== name) {
      continue;
    }
    const value = part.slice(separator + 1).trim();
    return value || undefined;
  }
  return undefined;
}

function requestToken(request: AuthenticatedRequest): string | undefined {
  return cookieValue(request.headers.cookie, SESSION_COOKIE_NAME);
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
    @Inject(ENV) private readonly env: Pick<Env, 'CORS_ORIGINS'>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const origin = request.headers.origin;
    if (
      origin &&
      (this.env.CORS_ORIGINS === '*' ||
        !this.env.CORS_ORIGINS.split(',').map((item) => item.trim()).includes(origin))
    ) {
      throw new ForbiddenException('Origine non autorisée.');
    }

    const token = requestToken(request);
    if (!token) {
      throw new UnauthorizedException('Authentification requise.');
    }
    const user = await this.auth.authenticate(token);
    if (!user) {
      throw new UnauthorizedException('Session invalide ou expirée.');
    }
    request.auth = user;
    return true;
  }
}
