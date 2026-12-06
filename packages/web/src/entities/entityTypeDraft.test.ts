import { describe, expect, it } from 'vitest';
import { effectiveGroupIds, toggleId } from './entityTypeDraft';

describe('toggleId', () => {
  it('adds a missing id at the end and removes a present one', () => {
    expect(toggleId(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleId(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']);
    expect(toggleId([], 'a')).toEqual(['a']);
  });
});

describe('effectiveGroupIds', () => {
  it('puts base groups first and drops duplicates', () => {
    expect(effectiveGroupIds(['a', 'b'], ['c', 'a'])).toEqual(['a', 'b', 'c']);
    expect(effectiveGroupIds([], [])).toEqual([]);
  });
});
