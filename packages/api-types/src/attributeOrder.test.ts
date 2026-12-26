import { describe, expect, it } from 'vitest';
import { reorderAmong } from './attributeOrder';

const items = (...orders: [string, number][]) =>
  orders.map(([id, sort_order]) => ({ id, sort_order }));

describe('reorderAmong', () => {
  it('trades the places of the given items and leaves the others', () => {
    expect(reorderAmong(items(['a', 1], ['x', 4], ['b', 5], ['c', 9]), ['c', 'a', 'b'])).toEqual(
      items(['c', 1], ['x', 4], ['a', 5], ['b', 9])
    );
  });

  it('numbers all items when some share a number', () => {
    expect(reorderAmong(items(['a', 0], ['x', 0], ['b', 0]), ['b', 'a'])).toEqual(
      items(['b', 0], ['x', 1], ['a', 2])
    );
  });

  it('ignores unknown ids', () => {
    expect(reorderAmong(items(['a', 0], ['b', 1]), ['b', 'gone', 'a'])).toEqual(
      items(['b', 0], ['a', 1])
    );
  });
});
