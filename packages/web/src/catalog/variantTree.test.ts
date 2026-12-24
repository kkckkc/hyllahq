import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { EntityTreeItem } from '@hyllahq/api-types/entitiesContract';
import { describe, expect, it } from 'vitest';
import { ancestorsOf, buildMatrix, moveTargets, ownerLevel, variantLabel } from './variantTree';

const item = (
  id: string,
  parent_id: string | null,
  level: number,
  axis_values: Record<string, unknown> = {}
): EntityTreeItem => ({
  id,
  parent_id,
  level,
  status: 'draft',
  title: null,
  axis_values,
  overrides: 0,
  unreviewed_overrides: 0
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
  { axes: ['colour'], attributes: ['note'] },
  { axes: ['size'], attributes: ['ean'] }
];
const attributes = [select('colour', ['red', 'blue']), select('size', ['s', 'm', 'l'], ['l'])];
const items = [
  item('root', null, 0),
  item('red', 'root', 1, { colour: 'red' }),
  item('blue', 'root', 1, { colour: 'blue' }),
  item('red-s', 'red', 2, { size: 's' })
];

describe('ownerLevel', () => {
  it('is the level that lists the attribute, and 0 for root attributes', () => {
    expect(ownerLevel(levels, 'colour')).toBe(1);
    expect(ownerLevel(levels, 'ean')).toBe(2);
    expect(ownerLevel(levels, 'description')).toBe(0);
  });
});

describe('ancestorsOf', () => {
  it('lists the parents nearest first', () => {
    expect(ancestorsOf(items, 'red-s').map(entry => entry.id)).toEqual(['red', 'root']);
    expect(ancestorsOf(items, 'root')).toEqual([]);
  });
});

describe('moveTargets', () => {
  it('offers the other parents one level up', () => {
    expect(moveTargets(items, 'red-s').map(entry => entry.id)).toEqual(['blue']);
  });

  it('offers nothing for a root, and never the record itself or what is below it', () => {
    expect(moveTargets(items, 'root')).toEqual([]);
    expect(moveTargets(items, 'red').map(entry => entry.id)).toEqual([]);
  });
});

describe('buildMatrix', () => {
  it('has a row per option of the first axis and a column per live option of the second', () => {
    const matrix = buildMatrix({ levels }, attributes, items)!;
    expect(matrix.columns.map(column => column.code)).toEqual(['s', 'm']);
    expect(matrix.rows.map(row => row.option.code)).toEqual(['red', 'blue']);
    expect(matrix.rows[0]!.cells).toEqual([
      { kind: 'exists', row: 'red', column: 's', id: 'red-s', status: 'draft' },
      { kind: 'missing', row: 'red', column: 'm', parentId: 'red' }
    ]);
    expect(matrix.rows[1]!.cells.every(cell => cell.kind === 'missing')).toBe(true);
  });

  it('leaves the parent open for a row that has no record yet', () => {
    const matrix = buildMatrix({ levels }, attributes, [item('root', null, 0)])!;
    expect(matrix.rows[0]).toMatchObject({ id: null });
    expect(matrix.rows[0]!.cells[0]).toMatchObject({
      kind: 'missing',
      parentId: null
    });
  });

  it('is only for two levels of one select axis each', () => {
    expect(buildMatrix({ levels: [levels[0]!] }, attributes, items)).toBeNull();
    expect(
      buildMatrix(
        { levels: [{ axes: ['colour', 'size'], attributes: [] }, levels[1]!] },
        attributes,
        items
      )
    ).toBeNull();
    expect(buildMatrix({ levels }, [attributes[0]!], items)).toBeNull();
  });
});

describe('variantLabel', () => {
  it('joins the axis values from the first level down, as option labels', () => {
    expect(variantLabel(items[3]!, items, attributes)).toBe('RED · S');
    expect(variantLabel(items[0]!, items, attributes)).toBe('');
  });
});
