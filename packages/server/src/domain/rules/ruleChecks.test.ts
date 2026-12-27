import type { RuleFilter } from '@hyllahq/api-types/rulesContract';
import { describe, expect, it } from 'vitest';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import type { RuleDb, RuleDefinition } from './db/rulesDatabase';
import { checkOf, judge, judgedLocales } from './ruleChecks';

const attribute = (id: string, extra: Partial<AttributeDb> = {}) =>
  ({ id, type: 'text', config: {}, localizable: false, archived: false, ...extra }) as AttributeDb;
const attributes = [
  attribute('use'),
  attribute('slogan', { localizable: true }),
  attribute('weight', { type: 'measurement', config: { family: 'weight', default_unit: 'kg' } })
];

type Condition = RuleFilter['conditions'][number];
const outdoor: Condition = {
  field: 'attribute',
  attribute_id: 'use',
  op: 'equals',
  value: 'outdoor'
};
const heavy: Condition = { field: 'attribute', attribute_id: 'weight', op: 'range', min: '2' };
const said: Condition = { field: 'attribute', attribute_id: 'slogan', op: 'is_not_empty' };
const shoes: Condition = { field: 'family', op: 'any_of', values: ['shoes'] };

const ruleOf = (
  record: Condition[],
  required: Condition[],
  { match = 'all', ...extra }: Partial<RuleDefinition> & { match?: RuleFilter['match'] } = {}
) =>
  ({
    id: 'rule',
    code: 'rule',
    name: 'Rule',
    entity_type_id: 'product',
    status: 'active',
    definition: {
      record_filter: { match: 'all', conditions: record },
      locales: ['*'],
      channels: ['web'],
      actions: [],
      check: {
        requirement: { match, conditions: required },
        severity: 'blocking',
        message: 'No'
      },
      ...extra
    }
  }) as unknown as RuleDb;

const families = new Set(['shoes']);
const usable = (rule: RuleDb) => checkOf(rule, attributes, families);
const run = (rule: RuleDb, values: Record<string, unknown>, family_id = 'shoes') =>
  judge(
    usable(rule)!,
    { family_id },
    Object.entries(values).map(([attribute_id, value]) => ({ attribute_id, value }))
  );
const passes = { unmet: [], applies: true, failed: [] };

describe('judge', () => {
  it('is only about the records that meet the conditions', () => {
    const rule = ruleOf([shoes, outdoor], [heavy]);
    expect(run(rule, { use: 'indoor' }, 'hats')).toEqual({
      unmet: [0, 1],
      applies: false,
      failed: []
    });
    expect(run(rule, { use: 'outdoor' })).toEqual({ ...passes, failed: [0] });
  });

  it('needs every condition, or one of them', () => {
    expect(run(ruleOf([], [outdoor, shoes]), {}, 'hats').failed).toEqual([0, 1]);
    expect(run(ruleOf([], [outdoor, shoes]), {}).failed).toEqual([0]);
    expect(run(ruleOf([], [outdoor, shoes], { match: 'any' }), {})).toEqual(passes);
  });

  it('compares measurements in one unit, and fails one that is empty', () => {
    const rule = ruleOf([], [heavy]);
    expect(run(rule, { weight: { amount: 2500, unit: 'g' } })).toEqual(passes);
    expect(run(rule, { weight: { amount: 1500, unit: 'g' } }).failed).toEqual([0]);
    expect(run(rule, {}).failed).toEqual([0]);
  });
});

describe('checkOf', () => {
  it('cannot be used once an attribute or family it asks about is gone', () => {
    expect(usable(ruleOf([shoes], [heavy]))).not.toBeNull();
    expect(checkOf(ruleOf([shoes], [heavy]), attributes, new Set())).toBeNull();
    expect(checkOf(ruleOf([], [heavy]), [], families)).toBeNull();
    expect(checkOf(ruleOf([], [heavy]), [{ ...attributes[2]!, archived: true }], families)).toBe(
      null
    );
    expect(usable(ruleOf([], [heavy], { check: undefined }))).toBeNull();
  });

  it('cannot be used when what it reads has got or lost its locales', () => {
    expect(usable(ruleOf([], [said]))).toBeNull();
    expect(usable(ruleOf([], [heavy], { locales: ['en'] }))).toBeNull();
  });

  it('is judged in the locales it shares with the channel, or once', () => {
    const localized = usable(ruleOf([], [said], { locales: ['en', 'sv'] }))!;
    expect(judgedLocales(localized, ['sv', 'de'])).toEqual(['sv']);
    expect(judgedLocales(usable(ruleOf([], [heavy]))!, ['sv', 'de'])).toEqual(['sv']);
    expect(judgedLocales(usable(ruleOf([], [heavy]))!, [])).toEqual(['']);
  });
});
