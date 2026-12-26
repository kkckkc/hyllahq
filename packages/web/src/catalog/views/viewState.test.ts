import { describe, expect, it } from 'vitest';
import type { SavedView } from '@hyllahq/api-types/savedViewsContract';
import { recordSearchOf } from '../searchFilter';
import { differsFromView, matchesView, viewSearch } from './viewState';

const view: SavedView = {
  id: 'v1',
  name: 'Drafts',
  entity_type_id: 't1',
  visibility: 'private',
  record_filter: {
    match: 'all',
    conditions: [{ field: 'completeness', channel: 'web', locale: '', max: 99 }]
  },
  list_options: { completeness_channel: 'web', completeness_locale: '' },
  columns: [],
  owned: true,
  owner_name: 'Anna',
  watching: false,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z'
};

describe('a saved view in the list URL', () => {
  it('opens as it was saved, and stays so on another page', () => {
    const search = viewSearch(view);
    expect(search).toEqual({
      view: 'v1',
      completenessChannel: 'web',
      completenessLocale: '',
      incomplete: true,
      columns: []
    });
    expect(differsFromView({ ...search, page: 2 }, view)).toBe(false);
  });

  it('differs once a filter or the columns are changed', () => {
    const search = viewSearch(view);
    expect(differsFromView({ ...search, q: 'shirt' }, view)).toBe(true);
    expect(differsFromView({ ...search, columns: undefined }, view)).toBe(true);
  });

  it('opens as conditions when the panel cannot show it, and is the same view', () => {
    const any: SavedView = {
      ...view,
      record_filter: {
        match: 'any',
        conditions: [
          { field: 'status', op: 'none_of', values: ['draft'] },
          { field: 'text', text: 'jacket' }
        ]
      }
    };
    const search = viewSearch(any);
    expect(search).toMatchObject({ view: 'v1', filter: any.record_filter });
    expect(search.completenessChannel).toBe('web');
    expect(differsFromView(search, any)).toBe(false);
    const all = { ...any.record_filter, match: 'all' as const };
    expect(matchesView({ ...search, filter: all }, any)).toBe(false);
  });

  it('leaves out a saved search that is too short, and says the view differs', () => {
    const short: SavedView = {
      ...view,
      record_filter: { match: 'all', conditions: [{ field: 'text', text: 'ab' }] }
    };
    expect(recordSearchOf(viewSearch(short)).record_filter.conditions).toEqual([]);
    expect(differsFromView(viewSearch(short), short)).toBe(true);
  });
});
