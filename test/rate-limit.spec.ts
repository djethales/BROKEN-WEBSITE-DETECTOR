jest.mock('@nestjs/common', () => {
  class MockHttpException extends Error {
    constructor(
      readonly body: unknown,
      readonly status?: number,
    ) {
      super(typeof body === 'string' ? body : (body as { message: string }).message);
    }
  }
  return {
    Global: () => (target: object) => target,
    HttpException: MockHttpException,
    Inject: () => () => undefined,
    Injectable: () => (target: object) => target,
    Logger: class {
      warn() {}
    },
    Module: () => (target: object) => target,
    ServiceUnavailableException: class extends MockHttpException {},
  };
});

import { ServiceUnavailableException } from '@nestjs/common';
import type { Response } from 'express';
import type Redis from 'ioredis';
import { clientNetwork } from '../src/rate-limit/client-ip';
import { RateLimitService } from '../src/rate-limit/rate-limit.service';

const env = {
  RATE_LIMIT_AUTH_WINDOW_MINUTES: 15,
  RATE_LIMIT_LOGIN_FAILURES: 5,
  RATE_LIMIT_LOGIN_PER_IP: 30,
  RATE_LIMIT_PASSWORD_RESET_PER_IP: 5,
  RATE_LIMIT_RUNS_PER_MINUTE: 10,
  RATE_LIMIT_IMPORTS_PER_MINUTE: 20,
  RATE_LIMIT_WEBHOOK_PER_MINUTE: 60,
  RATE_LIMIT_USER_PER_MINUTE: 300,
};

function setup(redis: object) {
  const setHeader = jest.fn();
  return {
    service: new RateLimitService(redis as unknown as Redis, env),
    response: { setHeader } as unknown as Response,
    setHeader,
  };
}

describe('RateLimitService', () => {
  it('accepts a request at the limit and refuses the next one', async () => {
    const redis = {
      status: 'ready',
      eval: jest.fn().mockResolvedValueOnce([5, 61_000]).mockResolvedValueOnce([6, 60_001]),
    };
    const { service, response, setHeader } = setup(redis);

    await service.enforce('login-failures', 'ip|a@example.test', response);
    expect(setHeader).not.toHaveBeenCalled();

    await expect(
      service.enforce('login-failures', 'ip|a@example.test', response),
    ).rejects.toMatchObject({
      status: 429,
      message: 'Trop de tentatives. Réessayez dans 2 minutes.',
    });
    expect(setHeader).toHaveBeenCalledWith('Retry-After', '61');
  });

  it('does not store the identity in clear text', async () => {
    const redis = { status: 'ready', eval: jest.fn().mockResolvedValue([1, 1000]) };
    const { service, response } = setup(redis);

    await service.enforce('login-failures', '203.0.113.5|a@example.test', response);

    expect(redis.eval.mock.calls[0][2]).toMatch(/^rate-limit:login-failures:[0-9a-f]{64}$/);
  });

  it.each(['login', 'login-failures', 'forgot-password', 'reset-password'] as const)(
    'refuses %s when Redis is unavailable',
    async (policy) => {
      const redis = { status: 'reconnecting', eval: jest.fn() };
      const { service, response } = setup(redis);

      await expect(service.enforce(policy, 'x', response)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(redis.eval).not.toHaveBeenCalled();
    },
  );

  it('keeps authenticated routes available when Redis is unavailable', async () => {
    const { service, response } = setup({ status: 'reconnecting' });

    await expect(service.enforce('user', 'x', response)).resolves.toBeUndefined();
    await expect(service.enforce('manual-runs', 'x', response)).resolves.toBeUndefined();
  });

  it('does not wait forever for a silent Redis', async () => {
    jest.useFakeTimers();
    try {
      const redis = { status: 'ready', eval: () => new Promise(() => undefined) };
      const { service, response } = setup(redis);
      const result = expect(service.enforce('login', 'x', response)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      await jest.advanceTimersByTimeAsync(1000);
      await result;
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('clientNetwork', () => {
  it.each([
    ['203.0.113.5', '203.0.113.5'],
    ['::ffff:203.0.113.5', '203.0.113.5'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:0db8:1:2::9', '2001:db8:1:2::/64'],
    ['2001:db8::9', '2001:db8:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    [undefined, 'unknown'],
  ])('groups %s as %s', (ip, expected) => {
    expect(clientNetwork(ip)).toBe(expected);
  });
});
