import { SetMetadata } from '@nestjs/common';

export const RATE_LIMIT_KEY = 'rateLimit';

/** Limite propre à une route, en plus de la limite générale par utilisateur. */
export type RouteRateLimit =
  | 'login'
  | 'forgot-password'
  | 'reset-password'
  | 'manual-runs'
  | 'site-imports'
  | 'webhook';

export const RateLimit = (limit: RouteRateLimit) => SetMetadata(RATE_LIMIT_KEY, limit);
