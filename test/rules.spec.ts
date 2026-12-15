import { Script } from 'node:vm';
import type { LogEntry } from '../src/common/types';
import { evaluateCheck } from '../src/rules/evaluate';
import { mergeRules, type StoredRule } from '../src/rules/organization-rules';
import { rulesFileSchema } from '../src/rules/rules.schema';
import { isPatternTooSlow, testUntrustedPattern } from '../src/rules/safe-pattern';
import fileRules from '../rules/error-rules.json';

const defaults = rulesFileSchema.parse(fileRules);
const stored = (values: Partial<StoredRule>): StoredRule => ({
  ruleId: 'CUSTOM',
  description: 'Règle du client',
  source: 'console',
  resourceType: null,
  urlMatch: null,
  textMatch: null,
  statusMatch: null,
  firstPartyOnly: null,
  minCount: null,
  domCheck: null,
  verdict: 'BROKEN',
  incidentType: 'OTHER',
  isActive: true,
  ...values,
});
const entry = (values: Partial<LogEntry>): LogEntry => ({
  source: 'console',
  level: 'error',
  text: '',
  isFirstParty: true,
  signature: 's',
  count: 1,
  ...values,
});
const cssFailure = entry({
  source: 'network',
  resourceType: 'stylesheet',
  status: '500',
  url: 'https://ex.com/a.css',
  text: 'HTTP 500',
});

function evaluate(rules: StoredRule[], entries: LogEntry[], visibleTextLength = 500) {
  return evaluateCheck({
    entries,
    dom: {
      stylesheetLinks: 1,
      accessibleStylesheets: 1,
      cssRulesTotal: 10,
      scriptCount: 1,
      visibleTextLength,
      scrollHeight: 1000,
      hasH1: true,
      hasHeader: true,
      hasMain: true,
      hasFooter: true,
      hasNav: true,
    },
    navigation: {
      documentStatus: 200,
      finalUrl: 'https://ex.com/',
      redirectCount: 0,
      error: null,
      blocked: false,
      challenge: false,
    },
    noiseSignatures: new Set(),
    rules: mergeRules(defaults, rules),
    visibleTextMinLength: 20,
    ignoredThirdPartyDomains: [],
    unknownThirdPartyPolicy: 'ignore',
  });
}

describe('organization rules', () => {
  it('keeps the default rules unchanged for an organization without rules', () => {
    expect(mergeRules(defaults, [])).toEqual(defaults);
    expect(evaluate([], [cssFailure])).toMatchObject({ verdict: 'BROKEN', incidentType: 'CSS_FAILED' });
  });

  it.each([
    ['HTTP', stored({ source: 'network', statusMatch: '^503$' }), entry({ source: 'network', status: '503', resourceType: 'fetch' })],
    ['JS', stored({ source: 'pageerror', textMatch: 'paiement' }), entry({ source: 'pageerror', text: 'Erreur paiement' })],
    ['console', stored({ textMatch: 'stock vide' }), entry({ text: 'Stock vide' })],
  ])('applies a custom %s rule', (_name, rule, log) => {
    expect(evaluate([], [log]).verdict).not.toBe('BROKEN');
    expect(evaluate([rule], [log])).toMatchObject({
      verdict: 'BROKEN',
      reason: 'Règle du client',
      matchedRules: [{ id: 'CUSTOM', count: 1 }],
    });
  });

  it('gives priority to the organization over a default rule', () => {
    const ignore = stored({ source: 'network', urlMatch: 'a\\.css', verdict: 'IGNORE', incidentType: null });
    expect(evaluate([ignore], [cssFailure]).verdict).toBe('HEALTHY');
  });

  it('replaces or disables a default rule with the same identifier', () => {
    const blank = { ruleId: 'BLANK_PAGE', source: 'dom', domCheck: 'visibleTextTooShort' };
    expect(evaluate([], [], 0).incidentType).toBe('BLANK_PAGE');
    expect(evaluate([stored({ ...blank, isActive: false })], [], 0).verdict).toBe('HEALTHY');
    expect(
      evaluate([stored({ ...blank, verdict: 'DOUBTFUL', incidentType: null })], [], 0).verdict,
    ).toBe('DOUBTFUL');
  });

  it('ignores inactive and invalid custom rules', () => {
    const log = entry({ text: 'stock vide' });
    expect(evaluate([stored({ textMatch: 'stock', isActive: false })], [log]).verdict).not.toBe('BROKEN');
    expect(evaluate([stored({ textMatch: '(' })], [log]).verdict).not.toBe('BROKEN');
    const invalidOverride = stored({ ruleId: 'CSS_FAILED', textMatch: '(' });
    expect(evaluate([invalidOverride], [cssFailure]).incidentType).toBe('CSS_FAILED');
  });
});

describe('untrusted patterns', () => {
  it('matches like a normal expression', () => {
    expect(testUntrustedPattern('^http.*\\.CSS$', 'https://ex.com/a.css')).toBe(true);
    expect(testUntrustedPattern('^abc$', 'abcd')).toBe(false);
  });

  it('interrupts a blocking expression, then skips it for ten minutes', () => {
    const warn = jest.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    const value = `${'a'.repeat(400)}!`;
    const started = Date.now();
    expect(testUntrustedPattern('(a+)+$', value)).toBe(false);
    expect(testUntrustedPattern('(a+)+$', 'aaa')).toBe(false);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(testUntrustedPattern('(a+)+$', 'aaa', Date.now() + 11 * 60 * 1000)).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('retries a normal expression when the machine was too busy to run it', () => {
    const cpu = jest.spyOn(process, 'cpuUsage').mockReturnValue({ user: 0, system: 0 });
    const runInContext = jest.spyOn(Script.prototype, 'runInContext').mockImplementationOnce(() => {
      throw new Error('Script execution timed out after 100ms');
    });
    expect(testUntrustedPattern('busy', 'too busy')).toBe(true);
    runInContext.mockRestore();
    cpu.mockRestore();
  });

  it('detects slow expressions and accepts every default one', () => {
    expect(isPatternTooSlow('(a+)+$')).toBe(true);
    expect(isPatternTooSlow('^(x|x)*$')).toBe(true);
    for (const rule of defaults) {
      for (const pattern of [rule.urlMatch, rule.textMatch, rule.statusMatch]) {
        expect(pattern ? isPatternTooSlow(pattern) : false).toBe(false);
      }
    }
  });
});
