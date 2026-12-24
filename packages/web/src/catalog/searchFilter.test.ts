import { describe, expect, it } from 'vitest';
import { filterOf, searchOf } from './searchFilter';

describe('the filter of uncategorized records', () => {
  it('goes from the URL to the search and back, as a saved view does', () => {
    const filter = filterOf({ uncategorized: 'master' });
    expect(filter).toEqual({ uncategorized_tree: 'master' });
    expect(searchOf(filter, null)).toEqual({ uncategorized: 'master' });
  });
});

describe('the filter on readiness', () => {
  it('goes from the URL to the search and back, as a saved view does', () => {
    const search = {
      readiness: 'not_ready',
      readinessChannel: 'web',
      readinessLocale: ''
    } as const;
    const filter = filterOf(search);
    expect(filter).toEqual({
      readiness: 'not_ready',
      readiness_channel: 'web',
      readiness_locale: ''
    });
    expect(searchOf(filter, null)).toEqual(search);
  });
});
