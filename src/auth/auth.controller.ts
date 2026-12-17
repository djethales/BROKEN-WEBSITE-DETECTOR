import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Inject } from '@nestjs/common';
import { ENV, type Env } from '../config/env';
import { CurrentUser } from './current-user.decorator';
import { AuthGuard, SESSION_COOKIE_NAME } from './auth.guard';
import { AuthService, type LoginResult, type UserOrganization } from './auth.service';
import type { AuthenticatedUser } from './auth.types';
import {
  ForgotPasswordDto,
  LoginDto,
  ResetPasswordDto,
  SwitchOrganizationDto,
} from './auth.dto';
import { Public } from './public.decorator';
import { clientNetwork } from '../rate-limit/client-ip';
import { RateLimit } from '../rate-limit/rate-limit.decorator';
import { RateLimitService } from '../rate-limit/rate-limit.service';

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
@ApiTags('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(ENV)
    private readonly env: Pick<Env, 'AUTH_SESSION_TTL_HOURS' | 'NODE_ENV' | 'CORS_ORIGINS'>,
    private readonly limiter: RateLimitService,
  ) {}

  @Public()
  @Post('login')
  @RateLimit('login')
  @ApiTooManyRequestsResponse({ description: 'Trop de tentatives ; voir l’en-tête Retry-After.' })
  @ApiOperation({ summary: 'Ouvrir une session' })
  @ApiBody({ type: LoginDto })
  @ApiOkResponse({ description: 'Session créée dans un cookie HttpOnly.' })
  async login(
    @Body() body: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ user: LoginResultUser; expiresAt: string }> {
    this.assertOriginAllowed(request);
    const result = await this.loginWithFailureLimit(body, request, response);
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
  @Post('forgot-password')
  @RateLimit('forgot-password')
  @ApiTooManyRequestsResponse({ description: 'Trop de tentatives ; voir l’en-tête Retry-After.' })
  @ApiOperation({ summary: 'Demander un lien de réinitialisation du mot de passe' })
  @ApiBody({ type: ForgotPasswordDto })
  @ApiOkResponse({ description: 'Un message générique est retourné pour toute adresse valide.' })
  async forgotPassword(
    @Body() body: ForgotPasswordDto,
    @Req() request: Request,
  ): Promise<{ message: string }> {
    this.assertOriginAllowed(request);
    await this.auth.requestPasswordReset(body.email);
    return {
      message: 'Si un compte correspond à cette adresse, un lien de réinitialisation lui sera envoyé.',
    };
  }

  @Public()
  @Post('reset-password')
  @RateLimit('reset-password')
  @ApiTooManyRequestsResponse({ description: 'Trop de tentatives ; voir l’en-tête Retry-After.' })
  @ApiOperation({ summary: 'Réinitialiser le mot de passe avec un jeton valide' })
  @ApiBody({ type: ResetPasswordDto })
  @ApiOkResponse({ description: 'Mot de passe modifié et sessions existantes révoquées.' })
  @ApiBadRequestResponse({ description: 'Jeton invalide, expiré ou mot de passe non conforme.' })
  async resetPassword(
    @Body() body: ResetPasswordDto,
    @Req() request: Request,
  ): Promise<{ message: string }> {
    this.assertOriginAllowed(request);
    await this.auth.resetPassword(body.token, body.newPassword);
    return { message: 'Votre mot de passe a été modifié. Vous pouvez vous connecter.' };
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

  @Get('organizations')
  @ApiOperation({ summary: 'Lister les organisations accessibles à l’utilisateur connecté' })
  @ApiOkResponse({ description: 'Organisations actives et rôle de l’utilisateur dans chacune.' })
  async listOrganizations(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ data: UserOrganization[] }> {
    return { data: await this.auth.listOrganizations(user) };
  }

  @Post('switch-organization')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Changer l’organisation de la session',
    description:
      'Les requêtes suivantes portent sur l’organisation choisie, avec le rôle que l’utilisateur y possède.',
  })
  @ApiBody({ type: SwitchOrganizationDto })
  @ApiOkResponse({ description: 'Profil de la session dans la nouvelle organisation.' })
  @ApiForbiddenResponse({ description: 'L’utilisateur n’est pas membre de cette organisation.' })
  switchOrganization(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: SwitchOrganizationDto,
  ): Promise<LoginResultUser> {
    return this.auth.switchOrganization(user, body.organizationId);
  }

  /**
   * Chaque essai est compté avant la vérification du mot de passe, pour que des
   * essais simultanés ne contournent pas la limite. Le compteur est remis à zéro
   * dès que l'essai n'est pas un échec d'identification.
   */
  private async loginWithFailureLimit(
    body: LoginDto,
    request: Request,
    response: Response,
  ): Promise<LoginResult> {
    const identity = `${clientNetwork(request.ip)}|${body.email.trim().toLowerCase()}`;
    await this.limiter.enforce('login-failures', identity, response);
    try {
      const result = await this.auth.login(body.email, body.password, body.organizationId);
      await this.limiter.reset('login-failures', identity);
      return result;
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) {
        await this.limiter.reset('login-failures', identity);
      }
      throw error;
    }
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
