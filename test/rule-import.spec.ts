import 'reflect-metadata';
import { evaluateRuleTable, ruleTemplateCsv } from '../src/imports/rule-candidates';
import { RuleImportService } from '../src/imports/rule-import.service';
import { readTableFile } from '../src/imports/table-file';

jest.mock('@nestjs/common', () => ({
  BadRequestException: class extends Error {
    readonly status = 400;
  },
  Injectable: () => () => undefined,
  UseInterceptors: () => () => undefined,
}));
jest.mock('@nestjs/platform-express', () => ({ FileInterceptor: () => undefined }));
jest.mock('../src/prisma/prisma.module', () => ({ PrismaService: class {} }));

const HEADER = 'Identifiant;Description;Erreurs concernées;Résultat';
const evaluate = async (text: string, existing: string[] = [], update = false) =>
  evaluateRuleTable(await readTableFile(Buffer.from(text)), new Set(existing), update);

describe('rule files', () => {
  it('accepts its own template, with inactive examples', async () => {
    const { accepted, rejected } = await evaluate(ruleTemplateCsv());
    expect(rejected).toEqual([]);
    expect(accepted).toHaveLength(2);
    expect(accepted[1]).toMatchObject({
      isActive: false,
      rule: {
        id: 'EXEMPLE_API_EN_PANNE',
        source: 'network',
        verdict: 'BROKEN',
        incidentType: 'HTTP_ERROR',
        statusMatch: '^5',
        minCount: 2,
        firstPartyOnly: true,
      },
    });
  });

  it('accepts technical names, in any column order', async () => {
    const { accepted } = await evaluate('verdict,source,ruleId,description,textMatch\nIGNORE,*,A,Bruit,x');
    expect(accepted[0]).toMatchObject({
      action: 'CREATE',
      isActive: undefined,
      rule: { id: 'A', source: '*', verdict: 'IGNORE', textMatch: 'x' },
    });
  });

  it('refuses unknown, repeated and missing columns', async () => {
    await expect(evaluate(`${HEADER};Texte erreur\nA;b;console;Ignorer;x`)).rejects.toThrow('Texte erreur');
    await expect(evaluate(`${HEADER};verdict\nA;b;console;Ignorer;x`)).rejects.toThrow('deux fois');
    await expect(evaluate('Identifiant;Description\nA;b')).rejects.toThrow('Résultat');
    await expect(evaluate(HEADER)).rejects.toThrow('aucune règle');
    await expect(evaluate(`${HEADER}\n${'A;b;console;Ignorer\n'.repeat(501)}`)).rejects.toThrow('500');
  });

  it.each([
    [';b;console;Ignorer;;;;;', 'Identifiant'],
    [`${'A'.repeat(81)};b;console;Ignorer;;;;;`, '80 caractères'],
    ['A;b;ailleurs;Ignorer;;;;;', 'ailleurs'],
    ['A;b;console;Super;;;;;', 'Super'],
    ['A;b;console;En panne;;;;;', 'type d’incident'],
    ['A;b;console;Ignorer;(;;;;', 'régulière'],
    ['A;b;console;Ignorer;(a+)+$;;;;', 'trop lente'],
    ['A;b;console;Ignorer;;0;;;', '1 à 10000'],
    ['A;b;console;Ignorer;;;peut-être;;', 'peut-être'],
    ['A;b;page;Ignorer;;;;;', 'vérification'],
    ['A;b;console;Ignorer;;;;Feuilles de style vides;', 'Contenu de la page'],
  ])('rejects %s with a reason', async (row, reason) => {
    const columns = 'Texte de l’erreur;minCount;Active;Vérification;Type d’incident';
    const { accepted, rejected } = await evaluate(`${HEADER};${columns}\n${row}`);
    expect(accepted).toEqual([]);
    expect(rejected).toEqual([expect.objectContaining({ line: 2, code: 'INVALID' })]);
    expect(rejected[0].reason).toContain(reason);
  });

  it('reports duplicates, and existing rules unless they are updated', async () => {
    const text = `${HEADER}\nA;b;console;Ignorer\nA;c;console;Ignorer\nB;d;console;Ignorer`;
    const ignored = await evaluate(text, ['B']);
    expect(ignored.accepted.map(({ rule }) => rule.description)).toEqual(['b']);
    expect(ignored.rejected.map(({ line, code }) => [line, code])).toEqual([
      [3, 'DUPLICATE'],
      [4, 'EXISTING'],
    ]);
    const updated = await evaluate(text, ['B'], true);
    expect(updated.accepted.map(({ action }) => action)).toEqual(['CREATE', 'UPDATE']);
  });
});

describe('RuleImportService', () => {
  const user = { userId: 'u', organizationId: 'org-a', role: 'ADMIN' } as never;
  const errorRule = {
    findMany: jest.fn(),
    createMany: jest.fn(),
    updateMany: jest.fn(),
  };
  const prisma = {
    errorRule,
    $transaction: (action: (tx: unknown) => unknown) => action({ errorRule }),
  };
  const service = new RuleImportService(prisma as never);
  const file = Buffer.from(
    `${HEADER};Texte de l’erreur\nB;b;console;Ignorer;x\nA;a;console;Ignorer;\nC;c;console;Ignorer;`,
  );

  beforeEach(() => {
    errorRule.findMany.mockResolvedValue([{ ruleId: 'A' }]);
    errorRule.createMany.mockResolvedValue({ count: 2 });
  });

  it('writes nothing when checking', async () => {
    const report = await service.importFile(user, file, { dryRun: true });
    expect(report).toMatchObject({ dryRun: true, total: 3, created: 2, updated: 0 });
    expect(errorRule.createMany).not.toHaveBeenCalled();
    expect(errorRule.updateMany).not.toHaveBeenCalled();
  });

  it('keeps the file order, clears emptied conditions and stays in the organization', async () => {
    const report = await service.importFile(user, file, { updateExisting: true });
    expect(report).toMatchObject({ dryRun: false, created: 2, updated: 1 });
    expect(errorRule.findMany.mock.calls[0][0].where).toEqual({ organizationId: 'org-a' });

    const { data } = errorRule.createMany.mock.calls[0][0];
    expect(data).toMatchObject([
      { organizationId: 'org-a', ruleId: 'B', isActive: true },
      { organizationId: 'org-a', ruleId: 'C', isActive: true },
    ]);
    expect(data[0].createdAt.getTime()).toBeLessThan(data[1].createdAt.getTime());

    const update = errorRule.updateMany.mock.calls[0][0];
    expect(update.where).toEqual({ organizationId: 'org-a', ruleId: 'A' });
    expect(update.data).toMatchObject({ textMatch: null, isActive: undefined });
  });

  it('answers 400 in French for a missing or unreadable file', async () => {
    await expect(service.importFile(user, undefined, {})).rejects.toMatchObject({ status: 400 });
    await expect(service.importFile(user, Buffer.from('<html>'), {})).rejects.toThrow('Format non reconnu');
  });
});
