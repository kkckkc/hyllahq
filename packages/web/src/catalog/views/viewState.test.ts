import { describe, expect, it } from 'vitest';
import { filterOf } from '../searchFilter';
import {
  differsFromView,
  isOpenable,
  matchesView,
  type OpenableView,
  viewSearch
} from './viewState';

const view: OpenableView = {
  id: 'v1',
  name: 'Drafts',
  entity_type_id: 't1',
  visibility: 'private',
  record_filter: {
    match: 'all',
    conditions: [{ field: 'completeness', channel: 'web', locale: '', max: 99 }]
  },
  list_options: { completeness_channel: 'web', completeness_locale: '' },
  query: { completeness_max: 99, completeness_locale: '', completeness_channel: 'web' },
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

  it('keeps a lower limit of completeness apart from incomplete', () => {
    const query = { ...view.query, completeness_max: undefined, completeness_min: 80 };
    const search = viewSearch({ ...view, query });
    expect(search).toMatchObject({ completenessMin: 80 });
    expect(search.incomplete).toBeUndefined();
    expect(filterOf(search)).toEqual({
      completeness_channel: 'web',
      completeness_locale: '',
      completeness_min: 80
    });
  });

  it('is not the list when the list has no words for it', () => {
    const { query: _, ...later } = view;
    expect(isOpenable(later)).toBe(false);
    expect(matchesView({}, later)).toBe(false);
  });

  it('leaves out a saved search that is too short, and says the view differs', () => {
    const short = { ...view, query: { q: 'ab' } };
    expect(filterOf(viewSearch(short))).toEqual({});
    expect(differsFromView(viewSearch(short), short)).toBe(true);
  });
});
