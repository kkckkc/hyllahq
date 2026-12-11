import type { EntityRelation, RelationType } from '@hyllahq/api-types/relationsContract';
import { describe, expect, it } from 'vitest';
import { groupRelations, relationData, relationOptions } from './relationGroups';

const type = (code: string, source: string[] = [], target: string[] = []) =>
  ({
    code,
    label: code,
    source_label: `${code} source`,
    target_label: `${code} target`,
    source_entity_types: source,
    target_entity_types: target
  }) as unknown as RelationType;

const relation = (type_code: string, direction: 'outgoing' | 'incoming', id: string) =>
  ({
    relation: { id, type_code },
    direction,
    other: { id: `other-${id}` },
    other_title: id
  }) as unknown as EntityRelation;

describe('groupRelations', () => {
  const types = [type('kit'), type('accessory')];

  it('groups by type and direction in type order, labelled from this end', () => {
    const groups = groupRelations(
      [
        relation('accessory', 'outgoing', 'a'),
        relation('kit', 'incoming', 'b'),
        relation('accessory', 'outgoing', 'c')
      ],
      types
    );
    expect(groups.map(group => [group.label, group.relations.length])).toEqual([
      ['kit target', 1],
      ['accessory source', 2]
    ]);
  });

  it('falls back to the type code for an unknown type', () => {
    expect(groupRelations([relation('gone', 'outgoing', 'a')], types)[0]?.label).toBe('gone');
  });
});

describe('relationOptions', () => {
  it('offers each end the entity type is allowed on', () => {
    const options = relationOptions(
      [type('any'), type('made', ['product'], ['brand']), type('other', ['brand'], ['brand'])],
      'product'
    );
    expect(options.map(option => `${option.type.code}:${option.direction}`)).toEqual([
      'any:outgoing',
      'any:incoming',
      'made:outgoing'
    ]);
    expect(options[2]?.otherTypes).toEqual(['brand']);
  });
});

describe('relationData', () => {
  const fields = [
    { key: 'qty', label: 'Quantity', kind: 'integer', required: true, min: 1 },
    { key: 'note', label: 'Note', kind: 'text', required: false },
    { key: 'primary', label: 'Primary', kind: 'boolean', required: false }
  ] as RelationType['fields'];

  it('builds typed data and skips empty optional fields', () => {
    expect(relationData(fields, { qty: '2', primary: 'true' })).toEqual({
      ok: true,
      data: { qty: 2, primary: true }
    });
  });

  it('names the first problem', () => {
    expect(relationData(fields, {})).toEqual({
      ok: false,
      message: 'Quantity is required'
    });
    expect(relationData(fields, { qty: '1.5' }).ok).toBe(false);
    expect(relationData(fields, { qty: '0' })).toEqual({
      ok: false,
      message: 'Quantity must be at least 1'
    });
  });
});
