import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Inject } from '@nestjs/common';
import { ENV, type Env } from '../config/env';
import { CurrentUser } from './current-user.decorator';
import { AuthGuard, SESSION_COOKIE_NAME } from './auth.guard';
import { AuthService } from './auth.service';
import type { AuthenticatedUser } from './auth.types';
import { LoginDto } from './auth.dto';
import { Public } from './public.decorator';

function requestSessionToken(request: Request): string | undefined {
  const header = request.headers.cookie;
  for (const part of header?.split(';') ?? []) {
    const separator = part.indexOf('=');
    if (separator >= 0 && part.slice(0, separator).trim() === SESSION_COOKIE_NAME) {
      return part.slice(separator + 1).trim() || undefined;
    }
  }
  return undefined;
}

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(ENV)
    private readonly env: Pick<Env, 'AUTH_SESSION_TTL_HOURS' | 'NODE_ENV' | 'CORS_ORIGINS'>,
  ) {}

  @Public()
  @Post('login')
  async login(
    @Body() body: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ user: LoginResultUser; expiresAt: string }> {
    this.assertOriginAllowed(request);
    const result = await this.auth.login(body.email, body.password, body.organizationId);
    response.cookie(SESSION_COOKIE_NAME, result.token, {
      httpOnly: true,
      secure: this.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: this.env.AUTH_SESSION_TTL_HOURS * 60 * 60 * 1000,
    });
    return { user: result.user, expiresAt: result.expiresAt.toISOString() };
  }

  @Public()
  @Post('logout')
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ ok: true }> {
    await this.auth.logout(requestSessionToken(request));
    response.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: this.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
    });
    return { ok: true };
  }

  @Get('me')
  getCurrentUser(
    @CurrentUser() user: AuthenticatedUser,
  ): Omit<AuthenticatedUser, 'sessionId'> {
    const { sessionId: _sessionId, ...profile } = user;
    return profile;
  }

  private assertOriginAllowed(request: Request): void {
    const origin = request.headers.origin;
    if (
      origin &&
      (this.env.CORS_ORIGINS === '*' ||
        !this.env.CORS_ORIGINS.split(',').map((item) => item.trim()).includes(origin))
    ) {
      throw new ForbiddenException('Origine non autorisée.');
    }
  }
}

type LoginResultUser = Omit<AuthenticatedUser, 'sessionId'>;
