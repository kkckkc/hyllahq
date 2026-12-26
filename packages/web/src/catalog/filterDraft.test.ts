import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import { describe, expect, it } from 'vitest';
import { replaceRow, withEmptyRow } from '../criteria/conditionRows';
import { draftOfFilter, filterOfDraft, isSameWritten } from './filterDraft';

const filter: RecordFilter = {
  match: 'any',
  conditions: [
    // Matches nothing, which the controls would take for unfinished
    { field: 'attribute', attribute_id: 'color', op: 'any_of', values: [] },
    { field: 'status', op: 'none_of', values: ['draft'] }
  ]
};

describe('the draft of a filter', () => {
  it('stands for the very same conditions until they are changed', () => {
    expect(filterOfDraft(draftOfFilter(filter), [])).toEqual(filter);
  });

  it('takes a changed row by what it asks now, and leaves out unfinished ones', () => {
    const draft = draftOfFilter(filter);
    const status = draft.rows[1]!;
    const changed = replaceRow(draft.rows, { ...status, asked: { values: ['active'] } });
    expect(filterOfDraft({ ...draft, rows: withEmptyRow(changed) }, [])).toEqual({
      match: 'any',
      conditions: [filter.conditions[0], { field: 'status', op: 'none_of', values: ['active'] }]
    });
    const emptied = replaceRow(draft.rows, { ...status, asked: { values: [] } });
    expect(filterOfDraft({ ...draft, rows: emptied }, []).conditions).toHaveLength(1);
  });

  it('tells all from any, also of a single condition', () => {
    const one = { conditions: filter.conditions.slice(1) };
    expect(isSameWritten({ ...one, match: 'all' }, { ...one, match: 'any' })).toBe(false);
  });
});
