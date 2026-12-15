import { createContext, Script } from 'node:vm';

/**
 * Les expressions saisies par une organisation sont exécutées dans le worker
 * partagé : une expression comme (a+)+$ pourrait le bloquer pour tous les
 * clients. Elles sont donc exécutées avec une durée maximale.
 */
const TEST_TIMEOUT_MS = 100;
const MAX_ATTEMPTS = 3;
const SUSPENSION_MS = 10 * 60 * 1000;

const sandbox = createContext({ pattern: '', values: [] as string[] });
const script = new Script(
  '(() => { const r = new RegExp(pattern, "i"); return values.some((value) => r.test(value)); })()',
);
const suspendedUntil = new Map<string, number>();

function run(pattern: string, values: string[]): boolean {
  sandbox.pattern = pattern;
  sandbox.values = values;
  for (let attempt = 1; ; attempt += 1) {
    const before = process.cpuUsage();
    try {
      return script.runInContext(sandbox, { timeout: TEST_TIMEOUT_MS }) as boolean;
    } catch (error) {
      // La limite est en temps réel : sur une machine saturée, une expression
      // normale peut l'atteindre sans avoir presque rien calculé.
      const { user, system } = process.cpuUsage(before);
      const stalled = (user + system) / 1000 < TEST_TIMEOUT_MS / 2;
      if (!stalled || attempt === MAX_ATTEMPTS) {
        throw error;
      }
    }
  }
}

/** Une expression trop lente est considérée sans correspondance, puis suspendue 10 minutes. */
export function testUntrustedPattern(pattern: string, value: string, now = Date.now()): boolean {
  if ((suspendedUntil.get(pattern) ?? 0) > now) {
    return false;
  }
  suspendedUntil.delete(pattern);
  try {
    return run(pattern, [value]);
  } catch {
    if (suspendedUntil.size > 1000) {
      suspendedUntil.clear();
    }
    suspendedUntil.set(pattern, now + SUSPENSION_MS);
    process.emitWarning(`Expression de règle suspendue 10 minutes : ${pattern.slice(0, 100)}`);
    return false;
  }
}

/** Essaie l'expression sur des textes répétitifs, qui révèlent les cas de blocage courants. */
export function isPatternTooSlow(pattern: string): boolean {
  const characters = new Set(['a', '0', ' ', '/', ...pattern.replace(/\W/g, '').slice(0, 30)]);
  try {
    run(
      pattern,
      [...characters].map((character) => `${character.repeat(300)}\u0000`),
    );
    return false;
  } catch {
    return true;
  }
}
