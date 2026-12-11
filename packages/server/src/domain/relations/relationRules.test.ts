import type { RelationField } from '@hyllahq/api-types/relationsContract';
import { describe, expect, it } from 'vitest';
import {
  isEntityTypeAllowed,
  validateRelationData,
  wouldCreateRelationCycle
} from './relationRules';

const quantity: RelationField = {
  key: 'quantity',
  label: 'Quantity',
  kind: 'integer',
  required: true,
  min: 1
};
const note: RelationField = {
  key: 'note',
  label: 'Note',
  kind: 'text',
  required: false
};

describe('validateRelationData', () => {
  it('accepts valid data', () => {
    expect(validateRelationData([quantity, note], { quantity: 2, note: 'x' })).toBeNull();
  });

  it('requires required fields', () => {
    expect(validateRelationData([quantity], {})).toMatch(/required/);
  });

  it('allows optional fields to be missing', () => {
    expect(validateRelationData([note], {})).toBeNull();
  });

  it('rejects unknown fields', () => {
    expect(validateRelationData([], { extra: 1 })).toMatch(/Unknown field/);
  });

  it('rejects wrong kinds, fractions and values below the minimum', () => {
    expect(validateRelationData([quantity], { quantity: '2' })).toMatch(/number/);
    expect(validateRelationData([quantity], { quantity: 1.5 })).toMatch(/whole/);
    expect(validateRelationData([quantity], { quantity: 0 })).toMatch(/at least 1/);
    expect(validateRelationData([note], { note: 3 })).toMatch(/text/);
    expect(
      validateRelationData([{ key: 'on', label: 'On', kind: 'boolean', required: false }], {
        on: 'yes'
      })
    ).toMatch(/true or false/);
  });

  it('accepts fractions for decimal fields', () => {
    expect(
      validateRelationData([{ key: 'm', label: 'M', kind: 'decimal', required: true }], { m: 1.5 })
    ).toBeNull();
  });
});

describe('isEntityTypeAllowed', () => {
  it('allows everything for an empty list', () => {
    expect(isEntityTypeAllowed([], 'product')).toBe(true);
  });

  it('checks the list otherwise', () => {
    expect(isEntityTypeAllowed(['product'], 'product')).toBe(true);
    expect(isEntityTypeAllowed(['product'], 'brand')).toBe(false);
  });
});

describe('wouldCreateRelationCycle', () => {
  const edge = (source_entity_id: string, target_entity_id: string) => ({
    source_entity_id,
    target_entity_id
  });

  it('detects a direct reverse edge', () => {
    expect(wouldCreateRelationCycle([edge('a', 'b')], 'b', 'a')).toBe(true);
  });

  it('detects an indirect cycle', () => {
    expect(wouldCreateRelationCycle([edge('a', 'b'), edge('b', 'c')], 'c', 'a')).toBe(true);
  });

  it('allows a diamond and unrelated edges', () => {
    const edges = [edge('a', 'b'), edge('a', 'c'), edge('b', 'd')];
    expect(wouldCreateRelationCycle(edges, 'c', 'd')).toBe(false);
    expect(wouldCreateRelationCycle(edges, 'x', 'y')).toBe(false);
  });

  it('terminates on existing cycles', () => {
    expect(wouldCreateRelationCycle([edge('a', 'b'), edge('b', 'a')], 'x', 'a')).toBe(false);
  });
});
