jest.mock('@nestjs/common', () => ({
  BadRequestException: class extends Error {
    constructor(message: string | string[]) {
      super(String(message));
    }
  },
  ForbiddenException: class extends Error {},
  Inject: () => () => undefined,
  Injectable: () => (target: object) => target,
  Logger: class {
    log(): void {}
    error(): void {}
  },
  Module: () => (target: object) => target,
}));
jest.mock('../src/prisma/prisma.module', () => ({ PrismaService: class {} }));

import { createServer, type AddressInfo } from 'node:net';
import type { AuthenticatedUser } from '../src/auth/auth.types';
import { envSchema, type Env } from '../src/config/env';
import { MailService } from '../src/mail/mail.module';
import { AppSettingsService } from '../src/settings/app-settings.service';
import { PlatformOwnerGuard } from '../src/settings/platform-owner.guard';
import { openSecret, sealSecret } from '../src/settings/secret-box';

const owner = { userId: 'u1' } as AuthenticatedUser;
const SECRET = 's'.repeat(32);
const base = {
  DATABASE_URL: 'postgresql://monitor@localhost:5432/monitor',
  REDIS_URL: 'redis://localhost:6379',
  SITES_ENDPOINT_URL: 'https://sites.example.test',
  SITES_ENDPOINT_TOKEN: 'jeton-source',
  MONITOR_TOKEN: 'a-valid-monitor-token',
  ADMIN_ALERT_EMAIL: 'admin@example.test',
  SETTINGS_SECRET: SECRET,
};

function setup(change: Record<string, string> = {}, rows = new Map<string, string>()) {
  const env: Env = envSchema.parse({ ...base, ...change });
  const prisma = {
    appSetting: {
      findMany: async () =>
        [...rows].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => ({ key, value })),
      upsert: ({ where, update }: { where: { key: string }; update: { value: string } }) =>
        rows.set(where.key, update.value),
      deleteMany: ({ where }: { where: { key: string } }) => rows.delete(where.key),
    },
    $transaction: async (operations: unknown[]) => operations,
  };
  return { env, rows, service: new AppSettingsService(env, prisma as never) };
}

describe('AppSettingsService', () => {
  const saved = process.env;
  beforeAll(() => {
    process.env = { ...base };
  });
  afterAll(() => {
    process.env = saved;
  });

  it('applies the values at once, encrypts the secrets and never returns them', async () => {
    const { env, rows, service } = setup();
    const listener = jest.fn();
    service.onChange(listener);
    const result = await service.update(owner, {
      MAIL_PROVIDER: 'smtp',
      SMTP_HOST: ' smtp.example.test ',
      SMTP_PORT: '465',
      SMTP_PASSWORD: 'Secret-SMTP-42',
      VIEWPORTS: 'desktop,mobile',
    });
    expect(env).toMatchObject({
      MAIL_PROVIDER: 'smtp',
      SMTP_HOST: 'smtp.example.test',
      SMTP_PORT: 465,
      SMTP_PASSWORD: 'Secret-SMTP-42',
      VIEWPORTS: ['desktop', 'mobile'],
      DATABASE_URL: base.DATABASE_URL,
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(rows.get('SMTP_PASSWORD')).not.toContain('Secret-SMTP-42');
    expect(JSON.stringify(result)).not.toContain('Secret-SMTP-42');
    expect(JSON.stringify(result)).not.toContain(base.MONITOR_TOKEN);
    expect(result.data.find((item) => item.key === 'SMTP_PASSWORD')).toMatchObject({
      value: null,
      isSet: true,
      isCustom: true,
    });

    // Le worker, qui lit la même base, obtient les mêmes valeurs.
    const worker = setup({}, rows);
    await worker.service.refresh();
    expect(worker.env.SMTP_PASSWORD).toBe('Secret-SMTP-42');

    await service.update(owner, { VIEWPORTS: null });
    expect(env.VIEWPORTS).toEqual(['desktop']);
    expect(rows.has('VIEWPORTS')).toBe(false);
  });

  it.each([
    [{ DATABASE_URL: 'postgresql://pirate' }, 'inconnu'],
    [{ SETTINGS_SECRET: 'x'.repeat(40) }, 'inconnu'],
    [{ SMTP_PORT: '70000' }, 'nombre entier'],
    [{ RATE_LIMIT_USER_PER_MINUTE: '1' }, 'nombre entier'],
    [{ MAIL_FROM: 'a@example.test\nBcc: b@example.test' }, 'valeur invalide'],
    [{ MAIL_FROM: 'faux' }, 'adresse'],
    [{ DASHBOARD_BASE_URL: 'javascript:alert(1)' }, 'http'],
    [{ BATCH_INTERVAL_CRON: 'jamais' }, 'choix inconnu'],
    [{ MAIL_PROVIDER: 'smtp' }, 'Serveur SMTP'],
    [{ MAIL_PROVIDER: 'resend' }, 'Clé API'],
    [{ SMTP_HOST: 12 }, 'valeur invalide'],
  ])('refuses %j and saves nothing', async (values, message) => {
    const { rows, service } = setup();
    await expect(service.update(owner, values)).rejects.toThrow(message);
    expect(rows.size).toBe(0);
  });

  it('does not send a stored secret to a new server', async () => {
    const { service } = setup();
    await service.update(owner, {
      MAIL_PROVIDER: 'smtp',
      SMTP_HOST: 'smtp.example.test',
      SMTP_PASSWORD: 'secret',
    });
    await expect(service.update(owner, { SMTP_HOST: 'autre.test' })).rejects.toThrow(
      'Mot de passe SMTP',
    );
    await expect(service.update(owner, { SITES_ENDPOINT_URL: 'https://autre.test' })).rejects.toThrow(
      'Jeton',
    );
    await service.update(owner, { SMTP_HOST: 'autre.test', SMTP_PASSWORD: 'nouveau' });
  });

  it('needs SETTINGS_SECRET for secrets, and reports a changed key', async () => {
    const without = setup({ SETTINGS_SECRET: '' });
    expect(without.service.list().secretsAvailable).toBe(false);
    await expect(without.service.update(owner, { SMTP_PASSWORD: 'x' })).rejects.toThrow(
      'SETTINGS_SECRET',
    );

    const rows = new Map([
      ['SMTP_PASSWORD', sealSecret('secret', 'SMTP_PASSWORD', SECRET)],
      ['SMTP_PORT', '465'],
    ]);
    const changed = setup({ SETTINGS_SECRET: 'z'.repeat(32) }, rows);
    await changed.service.refresh();
    expect(changed.env.SMTP_PORT).toBe(465);
    expect(
      changed.service.list().data.find((item) => item.key === 'SMTP_PASSWORD')?.isUnreadable,
    ).toBe(true);
  });

  it('keeps the previous values when the stored ones are invalid', async () => {
    const { env, service } = setup({}, new Map([['MAIL_PROVIDER', 'pigeon']]));
    await service.refresh();
    expect(env.MAIL_PROVIDER).toBe('console');
  });

  it('does not offer the logs as a mail mode in production', () => {
    const { service } = setup({ NODE_ENV: 'production', MAIL_PROVIDER: 'disabled' });
    const provider = service.list().data.find((item) => item.key === 'MAIL_PROVIDER');
    expect(provider?.options?.map((option) => option.value)).not.toContain('console');
  });
});

describe('secret box', () => {
  it('rejects a value moved to another setting', () => {
    const sealed = sealSecret('secret', 'SMTP_PASSWORD', SECRET);
    expect(openSecret(sealed, 'SMTP_PASSWORD', SECRET)).toBe('secret');
    expect(() => openSecret(sealed, 'MAIL_API_KEY', SECRET)).toThrow();
  });
});

describe('PlatformOwnerGuard', () => {
  it('allows only the owner of the default organization', () => {
    const context = (auth?: object) =>
      ({ switchToHttp: () => ({ getRequest: () => ({ auth }) }) }) as never;
    const guard = new PlatformOwnerGuard();
    expect(guard.canActivate(context({ isPlatformOwner: true }))).toBe(true);
    expect(() => guard.canActivate(context({ role: 'OWNER', isPlatformOwner: false }))).toThrow();
    expect(() => guard.canActivate(context())).toThrow();
  });
});

describe('MailService with SMTP', () => {
  const mail = { to: ['equipe@example.test'], subject: 'Sujet', text: 'Bonjour' };

  /** Serveur SMTP minimal : accepte une identification et garde ce qu'il reçoit. */
  async function smtpServer(acceptLogin: boolean) {
    const received: string[] = [];
    const server = createServer((socket) => {
      let inData = false;
      socket.write('220 test\r\n');
      socket.on('error', () => undefined);
      socket.on('data', (chunk) => {
        for (const line of chunk.toString().split('\r\n').filter(Boolean)) {
          received.push(line);
          if (inData) {
            if (line === '.') {
              inData = false;
              socket.write('250 ok\r\n');
            }
          } else if (line.startsWith('EHLO')) {
            socket.write('250-test\r\n250 AUTH PLAIN\r\n');
          } else if (line.startsWith('AUTH')) {
            socket.write(acceptLogin ? '235 ok\r\n' : '535 refused\r\n');
          } else if (line === 'DATA') {
            inData = true;
            socket.write('354 go\r\n');
          } else {
            socket.write('250 ok\r\n');
          }
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const env = envSchema.parse({
      ...base,
      MAIL_PROVIDER: 'smtp',
      MAIL_FROM: 'monitor@example.test',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String((server.address() as AddressInfo).port),
      SMTP_SECURITY: 'none',
      SMTP_USER: 'compte',
      SMTP_PASSWORD: 'secret',
    });
    return { received, env, close: () => new Promise((resolve) => server.close(resolve)) };
  }

  it('sends the message with the configured account', async () => {
    const { received, env, close } = await smtpServer(true);
    await new MailService(env).send(mail);
    await close();
    expect(received).toContain('MAIL FROM:<monitor@example.test>');
    expect(received).toContain('RCPT TO:<equipe@example.test>');
    expect(received).toContain('Subject: Sujet');
    expect(received).toContain(
      `AUTH PLAIN ${Buffer.from('\u0000compte\u0000secret').toString('base64')}`,
    );
  });

  it('reports a refused login, and a server without the required encryption', async () => {
    const { env, close } = await smtpServer(false);
    await expect(new MailService(env).send(mail)).rejects.toThrow('535');
    await expect(
      new MailService({ ...env, SMTP_SECURITY: 'starttls' }).send(mail),
    ).rejects.toThrow();
    await close();
  });

  it('fails clearly while the mail is disabled', async () => {
    const env = envSchema.parse({ ...base, MAIL_PROVIDER: 'disabled' });
    await expect(new MailService(env).send(mail)).rejects.toThrow('pas configuré');
  });
});
