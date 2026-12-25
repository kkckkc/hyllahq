import { describe, expect, it } from 'vitest';
import {
  documentsChanged,
  effectiveGroupIds,
  groupAttributes,
  hasRequirement,
  inOrder,
  moveId,
  sameOrder,
  toggleDocument,
  toggleId,
  toggleRequirement
} from './entityTypeDraft';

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

describe('the order of groups', () => {
  it('moves an id to a place in the list', () => {
    expect(moveId(['a', 'b', 'c'], 'a', 2)).toEqual(['b', 'c', 'a']);
    expect(moveId(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(moveId(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'b', 'c']);
    expect(moveId(['a'], 'x', 0)).toEqual(['a']);
  });

  it('tells another order from the same one', () => {
    expect(sameOrder(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(sameOrder(['a', 'b'], ['b', 'a'])).toBe(false);
    expect(sameOrder(['a'], ['a', 'b'])).toBe(false);
  });

  it('picks items in the order of the ids, without unknown ones', () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(inOrder(items, ['c', 'gone', 'a'])).toEqual([{ id: 'c' }, { id: 'a' }]);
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

describe('groupAttributes', () => {
  const groups = [{ id: 'g1' }, { id: 'g2' }, { id: 'g3' }];
  const attribute = (id: string, group_ids: string[], sort_order = 0) => ({
    id,
    group_ids,
    sort_order
  });

  it('lists attributes under their groups, in group order and by sort order', () => {
    const result = groupAttributes(
      [attribute('c', ['g2']), attribute('b', ['g1'], 2), attribute('a', ['g1'], 1)],
      groups
    );
    expect(result.map(entry => [entry.group?.id, entry.attributes.map(a => a.id)])).toEqual([
      ['g1', ['a', 'b']],
      ['g2', ['c']]
    ]);
  });

  it('lists an attribute in several groups once, under the first', () => {
    const result = groupAttributes([attribute('a', ['g2', 'g1'])], groups);
    expect(result.map(entry => entry.group?.id)).toEqual(['g1']);
  });

  it('puts attributes of none of the groups last, without a group', () => {
    const result = groupAttributes([attribute('a', ['g9']), attribute('b', ['g1'])], groups);
    expect(result.map(entry => entry.group?.id ?? null)).toEqual(['g1', null]);
  });

  it('leaves out empty groups', () => {
    expect(groupAttributes([], groups)).toEqual([]);
  });
});

describe('required documents', () => {
  const certificate = { channel: 'web', role_code: 'certificate' };
  const report = { channel: 'web', role_code: 'test_report' };

  it('toggles a document on and off', () => {
    expect(toggleDocument([], certificate)).toEqual([certificate]);
    expect(toggleDocument([certificate, report], certificate)).toEqual([report]);
  });

  it('is only changed by a draft that differs from what is saved', () => {
    expect(documentsChanged(null, [certificate])).toBe(false);
    expect(documentsChanged([certificate], [certificate])).toBe(false);
    expect(documentsChanged([report, certificate], [certificate, report])).toBe(false);
    expect(documentsChanged([certificate], [report])).toBe(true);
    expect(documentsChanged([], [certificate])).toBe(true);
  });
});
