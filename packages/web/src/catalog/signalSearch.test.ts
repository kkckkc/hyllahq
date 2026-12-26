import { describe, expect, it } from 'vitest';
import { recordSearchOf, searchOf } from './searchFilter';
import { parseSignalSearch } from './signalSearch';

describe('parseSignalSearch', () => {
  it('has nothing without a channel and a known kind', () => {
    expect(parseSignalSearch({ signalKind: 'rating', signalMin: '3' })).toEqual({});
    expect(parseSignalSearch({ signalChannel: 'web', signalKind: 'sales' })).toEqual({});
  });

  it('reads numbers from the address and drops what is not valid', () => {
    expect(
      parseSignalSearch({
        signalChannel: 'web',
        signalKind: 'rating',
        signalMin: '3.5',
        signalMax: 'abc',
        signalSort: 'asc'
      })
    ).toEqual({ signalChannel: 'web', signalKind: 'rating', signalMin: 3.5, signalSort: 'asc' });
    expect(
      parseSignalSearch({
        signalChannel: 'web',
        signalKind: 'listing_status',
        signalStatuses: ['live', 'gone']
      })
    ).toMatchObject({ signalStatuses: ['live'] });
  });

  it('survives a round trip through the API filter, as a saved view needs', () => {
    const search = {
      signalChannel: 'web',
      signalKind: 'return_rate' as const,
      signalLocale: '',
      signalMax: 0.1,
      signalSort: 'desc' as const
    };
    expect(searchOf(recordSearchOf(search))).toEqual(search);
  });
});
