import { describe, expect, it } from 'vitest';
import { filterByText, matchesText, parsePaletteQuery } from './paletteItems';

describe('parsePaletteQuery', () => {
  it('reads a leading > as actions only', () => {
    expect(parsePaletteQuery('  > new ')).toEqual({ actionsOnly: true, text: 'new' });
    expect(parsePaletteQuery('a > b')).toEqual({ actionsOnly: false, text: 'a > b' });
  });
});

describe('matchesText', () => {
  it('wants every word, in the label or the keywords, ignoring case', () => {
    expect(matchesText('TYPES ent', 'Entity types')).toBe(true);
    expect(matchesText('locales', 'Languages', 'locales')).toBe(true);
    expect(matchesText('entity roles', 'Entity types')).toBe(false);
    expect(matchesText('', 'Anything')).toBe(true);
  });
});

describe('filterByText', () => {
  it('puts labels that start with the text first', () => {
    const entries = [{ label: 'Import sources' }, { label: 'Sources' }, { label: 'Jobs' }];
    expect(filterByText(entries, 'sour').map(entry => entry.label)).toEqual([
      'Sources',
      'Import sources'
    ]);
  });
});
