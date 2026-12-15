import { envSchema } from '../src/config/env';

const productionConfig = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://monitor@localhost:5432/monitor',
  REDIS_URL: 'redis://localhost:6379',
  SITES_ENDPOINT_URL: 'https://sites.example.test',
  MONITOR_TOKEN: 'a-valid-monitor-token',
  ADMIN_ALERT_EMAIL: 'admin@example.test',
};

describe('production mail configuration', () => {
  it('rejects console email delivery in production', () => {
    const parsed = envSchema.safeParse(productionConfig);

    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.map((issue) => issue.path.join('.'))).toContain('MAIL_PROVIDER');
    }
  });

  it('requires an API key for an external email provider', () => {
    const parsed = envSchema.safeParse({
      ...productionConfig,
      MAIL_PROVIDER: 'resend',
      MAIL_API_KEY: '',
    });

    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.map((issue) => issue.path.join('.'))).toContain('MAIL_API_KEY');
    }
  });
});
