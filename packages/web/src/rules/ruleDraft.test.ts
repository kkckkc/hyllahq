import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Rule } from '@hyllahq/api-types/rulesContract';
import { describe, expect, it } from 'vitest';
import type { ConditionRow } from '../criteria/conditionRows';
import { draftOf, emptyDraft, newDraft, ruleOf, testsOf, withAttribute } from './ruleDraft';

const newRow: ConditionRow = { key: 0, field: null, asked: {} };

const attribute = (id: string, extra: Partial<Attribute> = {}) =>
  ({
    id,
    code: id,
    type: 'text',
    config: {},
    localizable: false,
    scopable: false,
    ...extra
  }) as Attribute;

const attributes = [
  attribute('name', { localizable: true }),
  attribute('season'),
  attribute('price', { type: 'price' })
];

const starting = { locales: ['en', 'sv'], channels: ['web'] };

describe('ruleOf', () => {
  it('starts a new rule with every language and channel, and writes those the target has', () => {
    const value = { kind: 'text', text: 'x' } as const;
    const draft = { ...newDraft(starting), name: 'A', value };
    expect(ruleOf({ ...draft, attributeId: 'name' }, attributes)?.target).toEqual({
      attribute_id: 'name',
      locales: ['en', 'sv'],
      channels: ['*']
    });
    const rule = ruleOf({ ...draft, attributeId: 'season' }, attributes)!;
    expect(rule.target).toEqual({ attribute_id: 'season', locales: ['*'], channels: ['*'] });
  });

  it('copies each language from itself unless one is chosen', () => {
    const all = [...attributes, attribute('summary', { localizable: true })];
    const rule: Rule = {
      id: '1',
      code: 'summary',
      entity_type_id: 'product',
      name: 'Summary',
      enabled: true,
      record_filter: { match: 'all', conditions: [] },
      target: { attribute_id: 'summary', locales: ['en', 'sv'], channels: ['*'] },
      action: { kind: 'copy', from: { attribute_id: 'name', channel: '*' }, mode: 'fill_empty' },
      problem: null
    };
    const { id, code, entity_type_id, problem, ...input } = rule;
    const draft = draftOf(rule, all, starting);
    expect(draft.fromLocale).toBeNull();
    expect(ruleOf(draft, all)).toStrictEqual(input);
    expect(ruleOf({ ...draft, fromLocale: 'en' }, all)?.action).toMatchObject({
      from: { attribute_id: 'name', locale: 'en', channel: '*' }
    });
    // Without languages of its own, the target has none to copy from
    const single = { ...draft, attributeId: 'season' };
    expect(ruleOf(single, all)).toBeNull();
    expect(ruleOf({ ...single, fromLocale: 'en' }, all)).not.toBeNull();
  });

  it('gives a rule back as it was read', () => {
    const rule: Rule = {
      id: '1',
      code: 'swedish',
      entity_type_id: 'product',
      name: 'Swedish name',
      enabled: true,
      record_filter: { match: 'all', conditions: [] },
      target: { attribute_id: 'name', locales: ['sv'], channels: ['*'] },
      action: {
        kind: 'copy',
        from: { attribute_id: 'name', locale: 'en', channel: '*' },
        mode: 'fill_empty'
      },
      problem: null
    };
    const { id, code, entity_type_id, problem, ...input } = rule;
    expect(ruleOf(draftOf(rule, attributes, starting), attributes)).toEqual(input);
  });

  it('needs a locale for a localized target and a value for a default', () => {
    const draft = { ...emptyDraft, name: 'A', attributeId: 'name' };
    expect(ruleOf(draft, attributes)).toBeNull();
    const value = { kind: 'text', text: 'x' } as const;
    expect(ruleOf({ ...draft, value }, attributes)).toBeNull();
    expect(ruleOf({ ...draft, value, locales: ['en'] }, attributes)).toMatchObject({
      target: { locales: ['en'], channels: ['*'] },
      action: { kind: 'default', value: 'x' }
    });
  });

  it('gives a calculation back as it was read, and needs a formula', () => {
    const rule: Rule = {
      id: '1',
      code: 'sales_price',
      entity_type_id: 'product',
      name: 'Sales price',
      enabled: true,
      record_filter: { match: 'all', conditions: [] },
      target: { attribute_id: 'season', locales: ['*'], channels: ['*'] },
      action: { kind: 'calculate', formula: 'round({cost:EUR} * 1.25, 2)', mode: 'keep_in_sync' },
      problem: null
    };
    const { id, code, entity_type_id, problem, ...input } = rule;
    const draft = draftOf(rule, attributes, starting);
    expect(ruleOf(draft, attributes)).toEqual(input);
    expect(ruleOf({ ...draft, formula: '  ' }, attributes)).toBeNull();
    // Only a price is written in a currency
    expect(ruleOf({ ...draft, currency: 'EUR' }, attributes)).toEqual(input);
  });

  it('gives a calculated price back as it was read, and needs a currency', () => {
    const rule: Rule = {
      id: '1',
      code: 'sales_price',
      entity_type_id: 'product',
      name: 'Sales price',
      enabled: true,
      record_filter: { match: 'all', conditions: [] },
      target: { attribute_id: 'price', locales: ['*'], channels: ['*'] },
      action: {
        kind: 'calculate',
        formula: '{cost:EUR} * 1.25',
        currency: 'EUR',
        mode: 'keep_in_sync'
      },
      problem: null
    };
    const { id, code, entity_type_id, problem, ...input } = rule;
    const draft = draftOf(rule, attributes, starting);
    expect(ruleOf(draft, attributes)).toEqual(input);
    expect(ruleOf({ ...draft, currency: '' }, attributes)).toBeNull();
    expect(ruleOf({ ...draft, currency: 'EU' }, attributes)).toBeNull();
  });

  it('gives conditions back as they were read', () => {
    const rule: Rule = {
      id: '1',
      code: 'summer',
      entity_type_id: 'product',
      name: 'Summer',
      enabled: true,
      record_filter: {
        match: 'any',
        conditions: [
          { field: 'family', op: 'none_of', values: ['shoes'] },
          { field: 'attribute', attribute_id: 'season', op: 'equals', value: 'summer' },
          { field: 'attribute', attribute_id: 'name', op: 'is_empty' },
          { field: 'attribute', attribute_id: 'cost', op: 'is_not_empty' },
          { field: 'attribute', attribute_id: 'weight', op: 'range', min: '2' },
          { field: 'attribute', attribute_id: 'colour', op: 'any_of', values: ['red'] },
          { field: 'attribute', attribute_id: 'image', op: 'not_equals', value: 'asset' }
        ]
      },
      target: { attribute_id: 'season', locales: ['*'], channels: ['*'] },
      action: { kind: 'default', value: 'x' },
      problem: null
    };
    const all = [
      ...attributes,
      ...Object.entries({
        cost: 'price',
        weight: 'number',
        colour: 'select',
        image: 'asset_reference'
      }).map(([id, type]) => attribute(id, { type } as Partial<Attribute>))
    ];
    expect(ruleOf(draftOf(rule, all, starting), all)?.record_filter).toEqual(rule.record_filter);
  });

  it('needs an attribute and a value for each condition', () => {
    const season = attributes[1]!;
    const draft = {
      ...emptyDraft,
      name: 'A',
      attributeId: 'season',
      value: { kind: 'text', text: 'x' } as const
    };
    const empty = newRow;
    expect(ruleOf({ ...draft, conditions: [empty] }, attributes)).toBeNull();
    const chosen = withAttribute(empty, season);
    expect(ruleOf({ ...draft, conditions: [chosen] }, attributes)).toBeNull();
    expect(
      ruleOf({ ...draft, conditions: [{ ...chosen, test: 'is_empty' }] }, attributes)
    ).toMatchObject({
      record_filter: {
        match: 'all',
        conditions: [{ field: 'attribute', attribute_id: 'season', op: 'is_empty' }]
      }
    });
  });

  it('only offers tests of being empty for a price', () => {
    const price = attribute('cost', { type: 'price' } as Partial<Attribute>);
    expect(testsOf(price)).toEqual(['is_empty', 'is_not_empty']);
    expect(withAttribute(newRow, price).test).toBe('is_empty');
    // A search cannot look an asset up, but a rule can compare it
    const image = attribute('image', { type: 'asset_reference' } as Partial<Attribute>);
    expect(testsOf(image)).toEqual(['equals', 'not_equals', 'is_empty', 'is_not_empty']);
  });

  it('keeps the test for another attribute that has it, but not the value', () => {
    const season = withAttribute(newRow, attributes[1]!);
    const typed = { ...season, value: { kind: 'text', text: 'summer' } as const };
    const name = withAttribute({ ...typed, test: 'is_not_empty' }, attributes[0]!);
    expect(name).toMatchObject({ attributeId: 'name', test: 'is_not_empty' });
    expect(withAttribute(typed, attributes[0]!).value).toBeUndefined();
    expect(withAttribute(typed, attributes[2]!).test).toBe('is_empty');
  });

  it('is no rule while a condition is on an attribute that is gone', () => {
    const rule: Rule = {
      id: '1',
      code: 'gone',
      entity_type_id: 'product',
      name: 'Gone',
      enabled: true,
      record_filter: {
        match: 'all',
        conditions: [{ field: 'attribute', attribute_id: 'deleted', op: 'equals', value: 'x' }]
      },
      target: { attribute_id: 'season', locales: ['*'], channels: ['*'] },
      action: { kind: 'default', value: 'x' },
      problem: null
    };
    const draft = draftOf(rule, attributes, starting);
    expect(draft.conditions).toMatchObject([{ attributeId: 'deleted', kept: 'x' }]);
    expect(ruleOf(draft, attributes)).toBeNull();
    expect(ruleOf({ ...draft, conditions: [] }, attributes)).not.toBeNull();
  });
});
