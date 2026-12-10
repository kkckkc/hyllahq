import { describe, expect, it } from 'vitest';
import {
  addLevel,
  isAxis,
  levelOf,
  removeLevel,
  sameLevels,
  setAttributeLevel,
  setAxes
} from './variantLevelsDraft';

const levels = [
  { axes: ['colour'], attributes: ['images'] },
  { axes: ['size'], attributes: ['gtin'] }
];

describe('variantLevelsDraft', () => {
  it('finds the owning level, with 0 for the root', () => {
    expect(levelOf(levels, 'colour')).toBe(1);
    expect(levelOf(levels, 'gtin')).toBe(2);
    expect(levelOf(levels, 'title')).toBe(0);
    expect(isAxis(levels, 'size')).toBe(true);
    expect(isAxis(levels, 'gtin')).toBe(false);
  });

  it('moves an attribute between levels and to the root', () => {
    expect(setAttributeLevel(levels, 'images', 2)[1]?.attributes).toEqual(['gtin', 'images']);
    expect(setAttributeLevel(levels, 'images', 0)[0]?.attributes).toEqual([]);
    expect(setAttributeLevel(levels, 'title', 1)[0]?.attributes).toEqual(['images', 'title']);
  });

  it('takes an attribute that becomes an axis from the level that owned it', () => {
    const next = setAxes(levels, 0, ['colour', 'gtin']);
    expect(next[0]?.axes).toEqual(['colour', 'gtin']);
    expect(next[1]?.attributes).toEqual([]);
  });

  it('adds and removes levels', () => {
    const added = addLevel(levels, ['fit']);
    expect(added).toHaveLength(3);
    expect(added[2]).toEqual({ axes: ['fit'], attributes: [] });
    expect(removeLevel(added, 1).map(level => level.axes)).toEqual([['colour'], ['fit']]);
  });

  it('compares levels by content', () => {
    expect(sameLevels(levels, structuredClone(levels))).toBe(true);
    expect(sameLevels(levels, removeLevel(levels, 1))).toBe(false);
  });
});
