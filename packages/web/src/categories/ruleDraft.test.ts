import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { SmartCriteria } from '@hyllahq/api-types/categoriesContract';
import type { Condition } from '@hyllahq/api-types/recordFilter';
import { describe, expect, it } from 'vitest';
import { nextKey, withoutRow } from '../criteria/conditionRows';
import {
  criteriaOf,
  draftOf,
  finishedRows,
  newRuleDraft,
  withAsked,
  withEmptyRow,
  withEntityType,
  withField
} from './ruleDraft';

const colour = { id: 'colour', type: 'select', config: {} } as unknown as Attribute;
const weight = { id: 'weight', type: 'number', config: {} } as unknown as Attribute;
const attributes = [colour, weight];

const active: Condition = { field: 'status', op: 'any_of', values: ['active'] };
const red: Condition = {
  field: 'attribute',
  attribute_id: 'colour',
  op: 'any_of',
  values: ['red'],
  locale: 'sv'
};
const criteria = (match: 'all' | 'any', ...conditions: Condition[]): SmartCriteria => ({
  entity_type_id: 'p',
  record_filter: { match, conditions }
});

describe('rule draft', () => {
  it('keeps criteria as they are when nothing is changed', () => {
    const given: SmartCriteria[] = [
      criteria('all'),
      criteria('all', active, red, { ...red, op: 'none_of', values: ['blue'] }),
      {
        ...criteria('any', active, {
          field: 'attribute',
          attribute_id: 'weight',
          op: 'not_equals',
          value: 5
        }),
        applies_to: 'variants'
      }
    ];
    for (const one of given) expect(criteriaOf(draftOf(one), attributes)).toEqual(one);
  });

  it('leaves unfinished rows out', () => {
    let draft = withEmptyRow(newRuleDraft('p'));
    draft = withField(draft, 0, 'text');
    draft = withEmptyRow(draft);
    draft = withField(draft, nextKey(draft.rows) - 1, 'attribute', colour);
    draft = withEmptyRow(draft);
    draft = withAsked(draft, 0, { text: 'ab' });
    expect(finishedRows(draft, attributes)).toEqual([]);
    draft = withAsked(draft, 0, { text: 'abc' });
    expect(criteriaOf(draft, attributes)).toEqual(criteria('all', { field: 'text', text: 'abc' }));
    const without = { ...draft, rows: withoutRow(draft.rows, 0) };
    expect(criteriaOf(without, attributes)).toEqual(criteria('all'));
  });

  it('forgets what was asked when a row becomes about something else', () => {
    const changed = withField(draftOf(criteria('all', red)), 0, 'attribute', weight);
    expect(changed.rows).toEqual([
      { key: 0, field: 'attribute', attributeId: 'weight', test: 'range', asked: {} }
    ]);
  });

  it('drops the families of another record type', () => {
    const family: Condition = { field: 'family', op: 'none_of', values: ['a'] };
    const draft = withEntityType(draftOf(criteria('all', family, active)), 'q');
    expect(criteriaOf(draft, attributes)).toEqual({
      ...criteria('all', active),
      entity_type_id: 'q'
    });
  });
});
