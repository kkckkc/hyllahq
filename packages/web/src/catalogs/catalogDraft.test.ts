import { describe, expect, it } from 'vitest';
import type { CategoryException } from '../categories/CategoryExceptions';
import { newRuleDraft } from '../categories/ruleDraft';
import { exceptionChanges } from './catalogDraft';

const one = (id: string, kind: 'pin' | 'exclude', entityTypeId = 'product'): CategoryException => ({
  id,
  title: id,
  kind,
  entityTypeId
});

describe('exceptionChanges', () => {
  it('names only what differs, for the types that have conditions', () => {
    const saved = [one('same', 'pin'), one('turned', 'pin'), one('gone', 'exclude')];
    const chosen = [one('same', 'pin'), one('turned', 'exclude'), one('new', 'pin')];
    const other = one('other', 'pin', 'brand');
    expect(
      exceptionChanges(
        [...saved, other],
        [...chosen, one('x', 'pin', 'brand')],
        [newRuleDraft('product')]
      )
    ).toEqual([
      { entity_id: 'turned', mode: 'exclude' },
      { entity_id: 'new', mode: 'include' },
      { entity_id: 'gone', mode: 'inherit' }
    ]);
  });
});
