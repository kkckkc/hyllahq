import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Rule } from '@hyllahq/api-types/rulesContract';
import { describe, expect, it } from 'vitest';
import { draftOf, emptyDraft, ruleOf } from './ruleDraft';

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

describe('ruleOf', () => {
  it('gives a rule back as it was read', () => {
    const rule: Rule = {
      id: '1',
      code: 'swedish',
      entity_type_id: 'product',
      name: 'Swedish name',
      enabled: true,
      family_ids: [],
      target: { attribute_id: 'name', locales: ['sv'], channels: ['*'] },
      action: {
        kind: 'copy',
        from: { attribute_id: 'name', locale: 'en', channel: '*' },
        mode: 'fill_empty'
      },
      problem: null
    };
    const { id, code, entity_type_id, problem, ...input } = rule;
    expect(ruleOf(draftOf(rule, attributes), attributes)).toEqual(input);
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
      family_ids: [],
      target: { attribute_id: 'season', locales: ['*'], channels: ['*'] },
      action: { kind: 'calculate', formula: 'round({cost:EUR} * 1.25, 2)', mode: 'keep_in_sync' },
      problem: null
    };
    const { id, code, entity_type_id, problem, ...input } = rule;
    const draft = draftOf(rule, attributes);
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
      family_ids: [],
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
    const draft = draftOf(rule, attributes);
    expect(ruleOf(draft, attributes)).toEqual(input);
    expect(ruleOf({ ...draft, currency: '' }, attributes)).toBeNull();
    expect(ruleOf({ ...draft, currency: 'EU' }, attributes)).toBeNull();
  });
});
