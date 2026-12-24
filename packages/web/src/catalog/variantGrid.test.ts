import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { EntityTreeItem } from '@hyllahq/api-types/entitiesContract';
import { describe, expect, it } from 'vitest';
import { buildGrid, levelCombinations, statsOf } from './variantGrid';

const item = (
  id: string,
  parent_id: string | null,
  level: number,
  axis_values: Record<string, unknown> = {},
  overrides = 0
): EntityTreeItem => ({
  id,
  parent_id,
  level,
  status: 'draft',
  title: null,
  axis_values,
  overrides,
  unreviewed_overrides: overrides
});

const select = (id: string, codes: string[], retired: string[] = []) =>
  ({
    id,
    type: 'select',
    config: {
      options: codes.map(code => ({
        code,
        label: code.toUpperCase(),
        retired: retired.includes(code)
      }))
    }
  }) as unknown as Attribute;

const levels = [
  { axes: ['colour'], attributes: [] },
  { axes: ['size'], attributes: [] }
];
const attributes = [select('colour', ['red', 'blue']), select('size', ['s', 'm', 'l'], ['l'])];
const items = [
  item('root', null, 0),
  item('red', 'root', 1, { colour: 'red' }),
  item('red-s', 'red', 2, { size: 's' }, 2),
  item('red-xl', 'red', 2, { size: 'xl' })
];

describe('levelCombinations', () => {
  it('lists the live choices of the axes, and nothing for an axis that is not a choice', () => {
    expect(levelCombinations(levels[1], attributes)?.map(entry => entry.label)).toEqual(['S', 'M']);
    expect(levelCombinations({ axes: ['note'], attributes: [] }, attributes)).toBeUndefined();
    expect(levelCombinations({ axes: [], attributes: [] }, attributes)).toBeUndefined();
  });

  it('combines the choices of several axes', () => {
    expect(
      levelCombinations({ axes: ['colour', 'size'], attributes: [] }, attributes)?.map(
        entry => entry.label
      )
    ).toEqual(['RED, S', 'RED, M', 'BLUE, S', 'BLUE, M']);
  });
});

describe('buildGrid', () => {
  const grid = buildGrid({ levels }, attributes, items, 'root', entry => entry.id)!;

  it('lists each offered combination, with a node for the ones that do not exist', () => {
    expect(grid.children.map(node => [node.label, node.item === null])).toEqual([
      ['red', false],
      ['BLUE', true]
    ]);
    expect(grid.children[0]!.children.map(node => [node.label, node.item === null])).toEqual([
      ['red-s', false],
      ['M', true],
      ['red-xl', false]
    ]);
    expect(grid.children[1]).toMatchObject({
      parentId: 'root',
      axes: { colour: 'blue' },
      offered: 2
    });
  });
});

describe('statsOf', () => {
  it('counts the last level as sellable and adds up the overrides', () => {
    const grid = buildGrid({ levels }, attributes, items, 'root', entry => entry.id)!;
    expect(statsOf(grid, 2)).toMatchObject({ offered: 5, existing: 2, missing: 3, overrides: 2 });
    expect(statsOf(grid, 2).leaves.map(leaf => leaf.id)).toEqual(['red-s', 'red-xl']);
  });
});
