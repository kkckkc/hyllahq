import type { Attribute, AttributeGroup } from '@hyllahq/api-types/attributesContract';
import { describe, expect, it } from 'vitest';
import { groupAttributes } from './entityValueGroups';

const attribute = (
  id: string,
  group_ids: string[],
  sort_order = 0,
  archived = false
): Attribute => ({
  id,
  workspace: 'default',
  code: id,
  label: id,
  labels: {},
  description: '',
  group_ids,
  scope: { kind: 'global' },
  localizable: false,
  scopable: false,
  key_attribute: false,
  overridable: false,
  sources: ['ui', 'rule:*', '*'],
  own_sources: null,
  sources_from: { kind: 'default' },
  sort_order,
  archived,
  created_at: '',
  updated_at: '',
  type: 'text',
  config: {}
});

const group = (id: string, sort_order: number): AttributeGroup => ({
  id,
  workspace: 'default',
  code: id,
  sources: null,
  label: id,
  labels: {},
  sort_order,
  scope: { kind: 'global' },
  created_at: '',
  updated_at: ''
});

describe('groupAttributes', () => {
  const attributes = [
    attribute('a', ['g2'], 2),
    attribute('b', ['g1', 'g2'], 1),
    attribute('c', [], 3),
    attribute('d', ['g1'], 4),
    attribute('old', ['g1'], 5, true)
  ];
  const groups = [group('g2', 2), group('g1', 1), group('empty', 3)];

  it('orders sections by group and lists multi-group attributes in each', () => {
    const sections = groupAttributes(['a', 'b', 'c', 'old'], attributes, groups, []);
    expect(sections.map(section => [section.id, section.attributes.map(a => a.id)])).toEqual([
      ['g1', ['b']],
      ['g2', ['b', 'a']],
      ['other', ['c']]
    ]);
  });

  it('follows the order of the family, then that of the workspace', () => {
    const idsOf = (order: string[]) =>
      groupAttributes(
        ['a', 'c', 'd', 'e'],
        [...attributes, attribute('e', ['g3'])],
        [...groups, group('g3', 0)],
        order
      ).map(section => section.id);
    expect(idsOf(['g2', 'g1', 'g3'])).toEqual(['g2', 'g1', 'g3', 'other']);
    expect(idsOf(['g2'])).toEqual(['g2', 'g3', 'g1', 'other']);
  });

  it('leaves out attributes outside the family', () => {
    expect(groupAttributes(['d'], attributes, groups, []).map(section => section.id)).toEqual([
      'g1'
    ]);
  });
});
