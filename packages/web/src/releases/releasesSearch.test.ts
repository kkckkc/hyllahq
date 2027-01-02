import { expect, it } from 'vitest';
import { periodStart, readReleasesSearch } from './releasesSearch';

it('keeps what the list can be limited to', () => {
  const search = { group: 'upcoming', channel: 'web', target: 't', period: 'year', q: 'winter' };
  expect(readReleasesSearch(search)).toEqual(search);
  expect(readReleasesSearch({ q: 12 })).toEqual({ q: '12' });
  expect(readReleasesSearch({ group: 'lost', channel: '', period: 'toString', tab: 'x' })).toEqual(
    {}
  );
});

it('starts a period at the start of a day', () => {
  const at = (hour: number) => periodStart('month', new Date(2026, 5, 30, hour));
  expect(at(1)).toBe(at(23));
  expect(at(1)).toBe(new Date(2026, 4, 31).toISOString());
});
