import type { RuleFilter } from '@hyllahq/api-types/rulesContract';
import { describe, expect, it } from 'vitest';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { unitsOfRule } from './ruleUnits';

const attribute = (id: string) =>
  ({
    id,
    code: id,
    type: 'text',
    config: {},
    localizable: false,
    scopable: false,
    archived: false
  }) as unknown as AttributeDb;

const unitOf = (record_filter: RuleFilter) =>
  unitsOfRule(
    {
      code: 'note',
      entity_type_id: 'product',
      definition: {
        record_filter,
        locales: ['*'],
        channels: ['*'],
        mode: 'fill_empty',
        output: 'write',
        runs: 'on_change',
        actions: [{ kind: 'default', attribute_id: 'note', value: 'x' }]
      }
    },
    ['note', 'brand', 'model'].map(attribute),
    new Set(['shoes'])
  )[0]!;

describe('the conditions of a unit', () => {
  const conditions: RuleFilter['conditions'] = [
    { field: 'attribute', attribute_id: 'brand', op: 'equals', value: 'Acme' },
    { field: 'family', op: 'any_of', values: ['shoes'] },
    { field: 'attribute', attribute_id: 'model', op: 'is_not_empty' }
  ];
  const judge = (match: 'all' | 'any', values: Record<string, unknown>, family_id: string) => {
    const unit = unitOf({ match, conditions });
    const read = ({ attributeId }: { attributeId: string }) => values[attributeId];
    return {
      matches: unit.matches!(read, { family_id }),
      unmet: unit.unmet!(read, { family_id })
    };
  };

  it('names those that fail when all must hold', () => {
    expect(judge('all', { brand: 'Zed', model: 'One' }, 'shirts')).toEqual({
      matches: false,
      unmet: [0, 1]
    });
    expect(judge('all', { brand: 'Acme', model: 'One' }, 'shoes')).toEqual({
      matches: true,
      unmet: []
    });
  });

  it('names all of them when none of any holds, and none when one does', () => {
    expect(judge('any', {}, 'shirts')).toEqual({ matches: false, unmet: [0, 1, 2] });
    expect(judge('any', {}, 'shoes')).toEqual({ matches: true, unmet: [] });
  });
});

describe('the units of a rule for catalogs', () => {
  const addressesOf = (scopable: boolean) =>
    unitsOfRule(
      {
        code: 'terms',
        entity_type_id: 'product',
        definition: {
          record_filter: { match: 'all', conditions: [] },
          locales: ['en', 'sv'],
          channels: ['*'],
          catalogs: ['germany', 'norway'],
          mode: 'fill_empty',
          output: 'write',
          runs: 'on_change',
          actions: [{ kind: 'default', attribute_id: 'terms', value: 'x' }]
        }
      },
      [{ ...attribute('terms'), localizable: true, scopable }],
      new Set()
    ).map(({ target: { locale, channel, catalog } }) => [locale, channel, catalog]);

  it('are one for each language and catalog', () => {
    expect(addressesOf(true)).toEqual([
      ['en', '', 'germany'],
      ['en', '', 'norway'],
      ['sv', '', 'germany'],
      ['sv', '', 'norway']
    ]);
  });

  it('are none for an attribute that does not vary, as that is the shared value', () => {
    expect(addressesOf(false)).toEqual([]);
  });
});
