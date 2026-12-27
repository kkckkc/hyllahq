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
