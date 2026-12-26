import type { RelationField } from '@hyllahq/api-types/relationsContract';
import { describe, expect, it } from 'vitest';
import type { RelationData } from './db/relationsDatabase';
import { structureProblems } from './relationTypeChange';

const quantity: RelationField = {
  key: 'quantity',
  label: 'Quantity',
  kind: 'integer',
  required: false
};

const structure = (overrides: Partial<Parameters<typeof structureProblems>[0]> = {}) => ({
  source_entity_types: [],
  target_entity_types: [],
  fields: [],
  unique_endpoint_pair: false,
  acyclic: false,
  ...overrides
});

const relation = (source: string, target: string, data: RelationData = {}) => ({
  source_entity_id: source,
  target_entity_id: target,
  data
});

describe('structureProblems', () => {
  it('names the entity types that are in use at an end', () => {
    const ends = [
      { side: 'source' as const, code: 'product', label: 'Product', count: 3 },
      { side: 'source' as const, code: 'brand', label: 'Brand', count: 1 },
      { side: 'target' as const, code: 'brand', label: 'Brand', count: 4 }
    ];
    const problems = (before: string[], after: string[]) =>
      structureProblems(
        structure({ source_entity_types: before }),
        structure({ source_entity_types: after }),
        [],
        ends
      );
    expect(problems([], ['product'])).toEqual(["1 relation has a source of type 'Brand'"]);
    expect(problems(['product', 'brand'], [])).toEqual([]);
    // Not made worse by this change
    expect(problems(['product'], ['product', 'other'])).toEqual([]);
  });

  it('refuses fields that existing data does not fit', () => {
    const relations = [relation('a', 'b', { quantity: 2 }), relation('a', 'c')];
    const change = (before: RelationField[], after: RelationField[]) =>
      structureProblems(structure({ fields: before }), structure({ fields: after }), relations, []);

    expect(change([quantity], [])).toEqual(["1 relation has a value for 'Quantity'"]);
    expect(change([quantity], [{ ...quantity, required: true }])).toEqual([
      "1 relation has no value for 'Quantity'"
    ]);
    expect(change([quantity], [{ ...quantity, min: 3 }])).toEqual([
      "1 relation has a value for 'Quantity' that would not be allowed"
    ]);
    expect(change([quantity], [{ ...quantity, kind: 'text' }])).toHaveLength(1);

    const note: RelationField = { key: 'note', label: 'Note', kind: 'text', required: false };
    expect(change([quantity], [quantity, note])).toEqual([]);
    expect(change([quantity], [quantity, { ...note, required: true }])).toEqual([
      "2 relations have no value for 'Note'"
    ]);
    expect(change([quantity], [{ ...quantity, label: 'Pieces', kind: 'decimal' }])).toEqual([]);
  });

  it('refuses rules that existing relations break', () => {
    const loop = [relation('a', 'b'), relation('b', 'c'), relation('c', 'a')];
    const twice = [relation('a', 'b'), relation('a', 'b')];
    const unique = structure({ unique_endpoint_pair: true });
    const acyclic = structure({ acyclic: true });
    expect(structureProblems(structure(), acyclic, loop, [])).toEqual([
      'Some relations form a cycle'
    ]);
    expect(structureProblems(structure(), acyclic, twice, [])).toEqual([]);
    expect(structureProblems(structure(), unique, twice, [])).toEqual([
      '1 relation repeats another between the same two entities'
    ]);
    expect(structureProblems(structure(), unique, loop, [])).toEqual([]);
    expect(structureProblems(acyclic, structure(), loop, [])).toEqual([]);
  });
});
