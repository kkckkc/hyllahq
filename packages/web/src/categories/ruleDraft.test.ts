import type { CategoryRule } from '@hyllahq/api-types/categoriesContract';
import { describe, expect, it } from 'vitest';
import {
  canAsk,
  canMatchAll,
  draftOf,
  finishedRows,
  newRuleDraft,
  ruleOf,
  withCriteria,
  withEntityType,
  withEmptyRow,
  withField
} from './ruleDraft';
import { type ConditionField, nextKey, withoutRow } from '../criteria/conditionRows';
import type { RuleDraft } from './ruleDraft';

/** Adds a row and says what it is about. */
const withRow = (draft: RuleDraft, field: ConditionField, attributeId?: string) =>
  withField(withEmptyRow(draft), nextKey(draft.rows), field, attributeId);

const red = { attribute_id: 'colour', values: ['red'] };
const heavy = { attribute_id: 'weight', min: '5' };

describe('rule draft', () => {
  it('keeps a rule as it is when nothing is changed', () => {
    const rules: CategoryRule[] = [
      { entity_type_id: 'p' },
      {
        entity_type_id: 'p',
        status: 'active',
        family_ids: ['a'],
        catalog: 'eu',
        q: 'sale',
        channel: 'web',
        identifier_system: 'gtin',
        outdated_locale: 'sv',
        completeness_channel: 'web',
        completeness_locale: '',
        completeness_min: 20,
        completeness_max: 99,
        signal_channel: 'shop',
        signal_kind: 'rating',
        signal_max: 3,
        locale: 'sv',
        attribute_filters: [red, heavy, { ...red, values: ['blue'] }]
      },
      {
        entity_type_id: 'p',
        applies_to: 'variants',
        any_of: [
          { status: 'active' },
          { status: 'draft' },
          { locale: 'sv', attribute_filters: [red] },
          { attribute_filters: [heavy] }
        ]
      }
    ];
    for (const rule of rules) expect(ruleOf(draftOf(rule))).toEqual(rule);
  });

  it('leaves unfinished rows out', () => {
    let draft = withRow(withRow(newRuleDraft('p'), 'text'), 'attribute', 'colour');
    draft = withCriteria(draft, 0, { q: 'ab' });
    expect(finishedRows(draft)).toEqual([]);
    expect(ruleOf(draft)).toEqual({ entity_type_id: 'p' });
    expect(ruleOf({ ...draft, match: 'any' })).toEqual({ entity_type_id: 'p' });
    draft = withCriteria(draft, 0, { q: 'abc' });
    expect(ruleOf({ ...draft, match: 'any' })).toEqual({
      entity_type_id: 'p',
      any_of: [{ q: 'abc' }]
    });
    expect(ruleOf({ ...draft, rows: withoutRow(draft.rows, 0) })).toEqual({ entity_type_id: 'p' });
  });

  it('takes each criterion once where all must match, and again where any may', () => {
    const all = withRow(withRow(newRuleDraft('p'), 'text'), 'attribute', 'colour');
    expect(canAsk(all, 9, 'text')).toBe(false);
    expect(canAsk(all, 9, 'attribute', 'colour')).toBe(false);
    expect(canAsk(all, 9, 'attribute', 'weight')).toBe(true);
    const any = { ...all, match: 'any' as const };
    expect(canAsk(any, 9, 'text')).toBe(true);
    expect(canMatchAll(any)).toBe(true);
    expect(canMatchAll(withRow(any, 'text'))).toBe(false);
  });

  it('lets a row keep what it is about, and change it for something new', () => {
    const all = draftOf({ entity_type_id: 'p', status: 'active', q: 'sale' });
    expect(canAsk(all, 0, 'status')).toBe(true);
    expect(canAsk(all, 0, 'text')).toBe(false);
    const changed = withField(all, 0, 'catalog');
    expect(changed.rows).toEqual([
      { key: 0, field: 'catalog', criteria: {} },
      { key: 1, field: 'text', criteria: { q: 'sale' } }
    ]);
    expect(ruleOf(changed)).toEqual({ entity_type_id: 'p', q: 'sale' });
  });

  it('asks nothing by rows that are about nothing yet', () => {
    const draft = draftOf({ entity_type_id: 'p', status: 'active' });
    const added = withEmptyRow(withEmptyRow(draft));
    expect(finishedRows(added)).toEqual(finishedRows(draft));
    expect(ruleOf(added)).toEqual(ruleOf(draft));
    expect(canMatchAll(added)).toBe(true);
  });

  it('reads attributes in one locale where all must match', () => {
    const all = draftOf({ entity_type_id: 'p', attribute_filters: [red, heavy] });
    const swedish = withCriteria(all, 0, { locale: 'sv' });
    expect(ruleOf(swedish)).toMatchObject({ locale: 'sv', attribute_filters: [red, heavy] });
    expect(withRow(swedish, 'attribute', 'size').rows.at(-1)?.criteria).toEqual({ locale: 'sv' });
    const any = withCriteria({ ...all, match: 'any' }, 0, { locale: 'sv' });
    expect(any.rows[1]?.criteria.locale).toBeUndefined();
    expect(canMatchAll(any)).toBe(false);
  });

  it('drops the families of another record type', () => {
    const draft = draftOf({ entity_type_id: 'p', family_ids: ['a'], status: 'active' });
    expect(ruleOf(withEntityType(draft, 'q'))).toEqual({ entity_type_id: 'q', status: 'active' });
  });
});
