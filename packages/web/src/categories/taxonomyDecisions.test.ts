import type { TaxonomyAffected, TaxonomyUpdate } from '@hyllahq/api-types/taxonomiesContract';
import { describe, expect, it } from 'vitest';
import { batchesOf, decisionsOf } from './taxonomyDecisions';

const ref = (id: string) => ({
  id,
  tree_code: 'google',
  external_id: id,
  path: [id],
  retired: true
});

const affected = (id: string, preselected: TaxonomyAffected['preselected']): TaxonomyAffected => ({
  category: ref(id),
  source: null,
  products: 1,
  suggestions: [],
  preselected
});

const update: TaxonomyUpdate = {
  id: 'u',
  tree_code: 'google',
  from_version: '1',
  to_version: '2',
  created_at: '2026-01-01T00:00:00.000Z',
  changes: 1,
  open: 3,
  change_list: null,
  items: [
    {
      id: 'merged',
      kind: 'merged',
      exact: true,
      before: [],
      after: [],
      affected: [
        affected('a', { target_id: 'x' }),
        affected('b', { target_id: null }),
        affected('c', null)
      ]
    }
  ]
};
const targets = (choices: Parameters<typeof decisionsOf>[1]) =>
  decisionsOf(update, choices).map(decision => [decision.category_id, decision.target_id]);

describe('decisionsOf', () => {
  it('takes what is pre-selected, also to stay, and leaves out what is undecided', () => {
    expect(targets({})).toEqual([
      ['a', 'x'],
      ['b', null]
    ]);
  });

  it('prefers what the user chose', () => {
    expect(targets({ 'a:': { target: null }, 'c:': { target: 'y' } })).toEqual([
      ['a', null],
      ['b', null],
      ['c', 'y']
    ]);
  });
});

it('splits decisions into the batches the API takes', () => {
  const [decision] = decisionsOf(update, {});
  expect(batchesOf(Array(2001).fill(decision)).map(batch => batch.length)).toEqual([1000, 1000, 1]);
  expect(batchesOf([])).toEqual([]);
});
