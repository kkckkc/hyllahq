import { describe, expect, it } from 'vitest';
import { deliveryRuleRowsOf, rulesInUse, rulesOfColumn, validationRulesOf } from './deliveryRules';
import { columnRow } from './deliveryTemplateDraft';

const title = columnRow({ name: 'title', type: 'template', template: '{brand}' });
const brand = columnRow({ name: 'maker', field: 'brand' });
const saved = [
  { field: 'brand', required: true },
  { field: 'title', of: 'column' as const, required: true }
];
const rows = deliveryRuleRowsOf(saved, [title, brand]);

describe('the rules of a target', () => {
  it('stay the same when they are saved unchanged', () => {
    expect(validationRulesOf(rows, [title, brand])).toEqual(saved);
  });

  it('follow a column that gets another name', () => {
    expect(validationRulesOf(rows, [{ ...title, name: 'headline' }, brand])[1]).toMatchObject({
      field: 'headline',
      of: 'column'
    });
  });

  it('about a column wait while it has no template', () => {
    const plain = { ...title, type: 'field' as const };
    expect(rulesInUse(rows, [plain, brand])).toEqual([rows[0]]);
    expect(validationRulesOf(rows, [])).toEqual([saved[0]]);
  });

  it('are told by what a column sends', () => {
    expect(rulesOfColumn(rows, title)).toEqual([rows[1]]);
    expect(rulesOfColumn(rows, brand)).toEqual([rows[0]]);
  });
});
