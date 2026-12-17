import { createHash } from 'node:crypto';
import {
  HttpException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Response } from 'express';
import type Redis from 'ioredis';
import { ENV, type Env } from '../config/env';
import { REDIS } from '../redis/redis.module';
import type { RouteRateLimit } from './rate-limit.decorator';

export type RateLimitPolicy = RouteRateLimit | 'login-failures' | 'user';

type RateLimitEnv = Pick<
  Env,
  | 'RATE_LIMIT_AUTH_WINDOW_MINUTES'
  | 'RATE_LIMIT_LOGIN_FAILURES'
  | 'RATE_LIMIT_LOGIN_PER_IP'
  | 'RATE_LIMIT_PASSWORD_RESET_PER_IP'
  | 'RATE_LIMIT_RUNS_PER_MINUTE'
  | 'RATE_LIMIT_IMPORTS_PER_MINUTE'
  | 'RATE_LIMIT_WEBHOOK_PER_MINUTE'
  | 'RATE_LIMIT_USER_PER_MINUTE'
>;

interface PolicySettings {
  limit: number;
  windowMs: number;
  /** Sans Redis : refuser la requête (true) ou la laisser passer (false). */
  failClosed: boolean;
}

const REDIS_TIMEOUT_MS = 1000;
const MINUTE_MS = 60_000;

// Incrément et expiration dans la même opération : pas de compteur sans fin de
// vie, et des requêtes simultanées ne peuvent pas dépasser la limite.
const CONSUME_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {count, ttl}
`;

function waitLabel(seconds: number): string {
  if (seconds < 60) {
    return `${seconds} seconde${seconds > 1 ? 's' : ''}`;
  }
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} minute${minutes > 1 ? 's' : ''}`;
}

@Injectable()
export class RateLimitService {
  private readonly logger = new Logger(RateLimitService.name);

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: RateLimitEnv,
  ) {}

  /** Compte une requête et la refuse (429) si la limite est dépassée. */
  async enforce(policy: RateLimitPolicy, identity: string, response: Response): Promise<void> {
    const { limit, windowMs, failClosed } = this.settings(policy);
    let count: number;
    let ttlMs: number;
    try {
      [count, ttlMs] = (await this.withTimeout(() =>
        this.redis.eval(CONSUME_SCRIPT, 1, this.key(policy, identity), windowMs),
      )) as [number, number];
    } catch (error) {
      this.warn(policy, error);
      if (failClosed) {
        throw new ServiceUnavailableException(
          'Service momentanément indisponible. Réessayez dans quelques instants.',
        );
      }
      return;
    }
    if (count <= limit) {
      return;
    }
    const retryAfter = Math.max(1, Math.ceil(ttlMs / 1000));
    response.setHeader('Retry-After', String(retryAfter));
    throw new HttpException(
      {
        statusCode: 429,
        error: 'Too Many Requests',
        message: `Trop de tentatives. Réessayez dans ${waitLabel(retryAfter)}.`,
      },
      429,
    );
  }

  async reset(policy: RateLimitPolicy, identity: string): Promise<void> {
    try {
      await this.withTimeout(() => this.redis.del(this.key(policy, identity)));
    } catch (error) {
      this.warn(policy, error);
    }
  }

  private settings(policy: RateLimitPolicy): PolicySettings {
    const authWindowMs = this.env.RATE_LIMIT_AUTH_WINDOW_MINUTES * MINUTE_MS;
    switch (policy) {
      case 'login':
        return { limit: this.env.RATE_LIMIT_LOGIN_PER_IP, windowMs: authWindowMs, failClosed: true };
      case 'login-failures':
        return { limit: this.env.RATE_LIMIT_LOGIN_FAILURES, windowMs: authWindowMs, failClosed: true };
      case 'forgot-password':
      case 'reset-password':
        return {
          limit: this.env.RATE_LIMIT_PASSWORD_RESET_PER_IP,
          windowMs: authWindowMs,
          failClosed: true,
        };
      case 'manual-runs':
        return { limit: this.env.RATE_LIMIT_RUNS_PER_MINUTE, windowMs: MINUTE_MS, failClosed: false };
      case 'site-imports':
        return {
          limit: this.env.RATE_LIMIT_IMPORTS_PER_MINUTE,
          windowMs: MINUTE_MS,
          failClosed: false,
        };
      case 'webhook':
        return {
          limit: this.env.RATE_LIMIT_WEBHOOK_PER_MINUTE,
          windowMs: MINUTE_MS,
          failClosed: false,
        };
      case 'user':
        return { limit: this.env.RATE_LIMIT_USER_PER_MINUTE, windowMs: MINUTE_MS, failClosed: false };
    }
  }

  /** L'identité est hachée : ni adresse IP ni courriel en clair dans Redis. */
  private key(policy: RateLimitPolicy, identity: string): string {
    return `rate-limit:${policy}:${createHash('sha256').update(identity).digest('hex')}`;
  }

  /** La connexion Redis partagée attend indéfiniment en cas de panne. */
  private async withTimeout<T>(command: () => Promise<T>): Promise<T> {
    if (this.redis.status !== 'ready') {
      throw new Error(`Redis indisponible (${this.redis.status})`);
    }
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        command(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('Redis ne répond pas')), REDIS_TIMEOUT_MS);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  private warn(policy: RateLimitPolicy, error: unknown): void {
    const reason = error instanceof Error ? error.message : 'erreur inconnue';
    this.logger.warn(`Limitation « ${policy} » non appliquée : ${reason}`);
  }
}
