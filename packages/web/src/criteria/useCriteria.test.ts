import { describe, expect, it } from 'vitest';
import { filterOfDraft, finishedRows } from '../catalog/filterDraft';
import { initialDraft, NO_CRITERIA } from './useCriteria';

describe('the draft that editing criteria starts from', () => {
  it('stands for the criteria as they are', () => {
    expect(filterOfDraft(initialDraft(NO_CRITERIA), [])).toEqual(NO_CRITERIA);
  });

  it('is unfinished when the criteria are not known, rather than every record', () => {
    const draft = initialDraft(null);
    expect(draft.rows).toHaveLength(1);
    expect(finishedRows(draft, [])).toEqual([]);
  });
});
