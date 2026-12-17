import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { z } from 'zod';
import type { AuthenticatedUser } from '../auth/auth.types';
import { ENV, envSchema, type Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.module';
import { openSecret, sealSecret } from './secret-box';
import { SETTINGS, settingByKey, type SettingDefinition } from './settings-catalog';

const REFRESH_MS = 15_000;
const MAX_LENGTH = 2_000;

/** Un secret enregistré ne doit pas partir vers un nouveau destinataire sans être ressaisi. */
const boundSecrets: Array<{ target: keyof Env; secret: keyof Env }> = [
  { target: 'SMTP_HOST', secret: 'SMTP_PASSWORD' },
  { target: 'MAIL_PROVIDER', secret: 'MAIL_API_KEY' },
  { target: 'SITES_ENDPOINT_URL', secret: 'SITES_ENDPOINT_TOKEN' },
];

type Overrides = Record<string, string>;

function asText(value: unknown): string {
  return Array.isArray(value) ? value.join(',') : String(value ?? '');
}

/**
 * Réglages de l'interface, enregistrés en base. Ils complètent l'objet ENV sur
 * place : tous les services lisent la nouvelle valeur sans redémarrage. L'API et
 * le worker relisent la base régulièrement.
 */
@Injectable()
export class AppSettingsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AppSettingsService.name);
  private readonly base: Env;
  private readonly listeners: Array<() => void | Promise<void>> = [];
  private overrides: Overrides = {};
  private unreadable = new Set<string>();
  private signature = '[]';
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
  ) {
    this.base = { ...env };
  }

  async onModuleInit(): Promise<void> {
    await this.refreshSafely();
    this.timer = setInterval(() => void this.refreshSafely(), REFRESH_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** Pour les valeurs lues une seule fois, comme les planifications. */
  onChange(listener: () => void | Promise<void>): void {
    this.listeners.push(listener);
  }

  /** Une base momentanément absente laisse les derniers réglages en place. */
  async refreshSafely(): Promise<void> {
    try {
      await this.refresh();
    } catch (error) {
      this.logger.error({ error: String(error) }, 'paramètres généraux non relus');
    }
  }

  async refresh(): Promise<void> {
    const rows = await this.prisma.appSetting.findMany({
      orderBy: { key: 'asc' },
      select: { key: true, value: true },
    });
    const signature = JSON.stringify(rows);
    if (signature === this.signature) {
      return;
    }
    const overrides: Overrides = {};
    const unreadable = new Set<string>();
    for (const { key, value } of rows) {
      const setting = settingByKey.get(key);
      if (!setting) {
        continue;
      }
      try {
        overrides[key] =
          setting.type === 'secret' ? openSecret(value, key, this.base.SETTINGS_SECRET) : value;
      } catch {
        unreadable.add(key);
        this.logger.error({ key }, 'secret illisible : SETTINGS_SECRET a-t-il changé ?');
      }
    }
    this.signature = signature;
    this.overrides = overrides;
    this.unreadable = unreadable;
    const parsed = this.parse(overrides);
    if (!parsed.success) {
      this.logger.error(
        { keys: parsed.error.issues.map((issue) => issue.path.join('.')) },
        'paramètres généraux invalides : réglages précédents conservés',
      );
      return;
    }
    Object.assign(this.env, parsed.data);
    for (const listener of this.listeners) {
      try {
        await listener();
      } catch (error) {
        this.logger.error({ error: String(error) }, 'paramètre non appliqué');
      }
    }
  }

  /** Les secrets ne sortent jamais : seule leur présence est indiquée. */
  list() {
    return {
      secretsAvailable: this.base.SETTINGS_SECRET !== '',
      data: this.catalog().map((setting) => {
        const secret = setting.type === 'secret';
        const value = asText(this.env[setting.key]);
        return {
          ...setting,
          value: secret ? null : value,
          defaultValue: secret ? null : asText(this.base[setting.key]),
          isSet: value !== '',
          isCustom: setting.key in this.overrides || this.unreadable.has(setting.key),
          isUnreadable: this.unreadable.has(setting.key),
        };
      }),
    };
  }

  /** `null` revient à la valeur du fichier de configuration. */
  async update(user: AuthenticatedUser, values: Record<string, unknown>) {
    await this.refresh();
    const catalog = this.catalog();
    const changes = Object.entries(values).map(([key, value]) => {
      const setting = catalog.find((item) => item.key === key);
      if (!setting) {
        throw new BadRequestException(`Paramètre inconnu : ${key.slice(0, 80)}.`);
      }
      return { setting, value: value === null ? null : this.check(setting, value) };
    });
    if (changes.length === 0) {
      return this.list();
    }

    const next = { ...this.overrides };
    for (const { setting, value } of changes) {
      if (value === null) {
        delete next[setting.key];
      } else {
        next[setting.key] = value;
      }
    }
    const parsed = this.parse(next);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues.map((issue) => {
          const label = settingByKey.get(String(issue.path[0]))?.label;
          return label ? `${label} : ${issue.message}` : issue.message;
        }),
      );
    }
    this.assertSecretsFollow(parsed.data, values);

    await this.prisma.$transaction(
      changes.map(({ setting: { key, type }, value }) => {
        if (value === null) {
          return this.prisma.appSetting.deleteMany({ where: { key } });
        }
        const data = {
          value: type === 'secret' ? sealSecret(value, key, this.base.SETTINGS_SECRET) : value,
          updatedById: user.userId,
        };
        return this.prisma.appSetting.upsert({
          where: { key },
          create: { key, ...data },
          update: data,
        });
      }),
    );
    this.logger.log(
      { userId: user.userId, keys: changes.map(({ setting }) => setting.key) },
      'paramètres généraux modifiés',
    );
    await this.refresh();
    return this.list();
  }

  private catalog(): SettingDefinition[] {
    if (this.base.NODE_ENV !== 'production') {
      return SETTINGS;
    }
    // En production, les liens de réinitialisation ne doivent pas finir dans les journaux.
    return SETTINGS.map((setting) =>
      setting.key === 'MAIL_PROVIDER'
        ? { ...setting, options: setting.options?.filter(({ value }) => value !== 'console') }
        : setting,
    );
  }

  private parse(overrides: Overrides) {
    return envSchema.safeParse({
      ...process.env,
      ...Object.fromEntries(SETTINGS.map(({ key }) => [key, asText(this.base[key])])),
      NODE_ENV: this.base.NODE_ENV,
      SETTINGS_SECRET: this.base.SETTINGS_SECRET,
      ...overrides,
    });
  }

  private check(setting: SettingDefinition, input: unknown): string {
    const fail = (reason: string): never => {
      throw new BadRequestException(`${setting.label} : ${reason}`);
    };
    // Un retour à la ligne permettrait d'ajouter un en-tête HTTP ou de courriel.
    if (typeof input !== 'string' || input.length > MAX_LENGTH || /\p{Cc}/u.test(input)) {
      return fail('valeur invalide.');
    }
    if (setting.type === 'secret') {
      return this.base.SETTINGS_SECRET === ''
        ? fail('ajoutez d’abord SETTINGS_SECRET dans la configuration du serveur.')
        : input;
    }
    const value = input.trim();
    switch (setting.type) {
      case 'number': {
        const { min = 0, max = Number.MAX_SAFE_INTEGER } = setting;
        const number = Number(value);
        return /^\d+$/.test(value) && number >= min && number <= max
          ? String(number)
          : fail(`entrez un nombre entier de ${min} à ${max}.`);
      }
      case 'select':
        return setting.options?.some((option) => option.value === value) ||
          value === asText(this.base[setting.key])
          ? value
          : fail('choix inconnu.');
      case 'email':
        return z.string().email().safeParse(value).success
          ? value
          : fail('l’adresse n’est pas valide.');
      case 'url':
        return /^https?:\/\//i.test(value) && z.string().url().safeParse(value).success
          ? value
          : fail('entrez une adresse complète, en http:// ou https://.');
      default:
        return value;
    }
  }

  private assertSecretsFollow(next: Env, values: Record<string, unknown>): void {
    for (const { target, secret } of boundSecrets) {
      const unused =
        target === 'MAIL_PROVIDER' && !['resend', 'brevo'].includes(next.MAIL_PROVIDER);
      if (
        !unused &&
        next[target] !== this.env[target] &&
        next[secret] !== '' &&
        !(typeof values[secret] === 'string')
      ) {
        throw new BadRequestException(
          `« ${settingByKey.get(target)?.label} » a changé : saisissez aussi « ${settingByKey.get(secret)?.label} ».`,
        );
      }
    }
  }
}
