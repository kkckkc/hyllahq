import { describe, expect, it } from 'vitest';
import { effectiveGroupIds, hasRequirement, toggleId, toggleRequirement } from './entityTypeDraft';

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

describe('toggleRequirement', () => {
  const web = { channel: 'web', attribute_id: 'name' };
  const amazon = { channel: 'amazon', attribute_id: 'name' };

  it('adds and removes one channel and attribute pair at a time', () => {
    expect(toggleRequirement([web], amazon)).toEqual([web, amazon]);
    expect(toggleRequirement([web, amazon], web)).toEqual([amazon]);
    expect(hasRequirement([web], amazon)).toBe(false);
  });
});
