import { describe, expect, it } from 'vitest';
import {
  describeEntityTypes,
  describeFields,
  emptyFieldDraft,
  fieldsProblem,
  toFields
} from './relationTypeDraft';

const quantity = {
  label: 'Quantity',
  kind: 'integer' as const,
  required: true,
  min: '1'
};

describe('fieldsProblem', () => {
  it('accepts no fields and valid fields', () => {
    expect(fieldsProblem([])).toBeNull();
    expect(fieldsProblem([quantity, { ...quantity, label: 'Position', min: '' }])).toBeNull();
  });

  it('rejects an empty name and a name without a letter', () => {
    expect(fieldsProblem([emptyFieldDraft()])).toMatch(/needs a name/);
    expect(fieldsProblem([{ ...quantity, label: '123' }])).toMatch(/needs a name/);
  });

  it('rejects names that give the same key', () => {
    expect(fieldsProblem([quantity, { ...quantity, label: 'quantity' }])).toMatch(/quantity/);
  });

  it('rejects a minimum that is not a number', () => {
    expect(fieldsProblem([{ ...quantity, min: 'abc' }])).toMatch(/minimum/);
  });

  it('ignores the minimum of a field that is not numeric', () => {
    expect(
      fieldsProblem([{ label: 'Note', kind: 'text', required: false, min: 'abc' }])
    ).toBeNull();
  });
});

describe('toFields', () => {
  it('derives keys and parses the minimum', () => {
    expect(toFields([{ ...quantity, label: ' Pack size ' }])).toEqual([
      {
        key: 'pack_size',
        label: 'Pack size',
        kind: 'integer',
        required: true,
        min: 1
      }
    ]);
  });

  it('leaves out an empty minimum and the minimum of other kinds', () => {
    expect(toFields([{ ...quantity, min: '' }])[0]).not.toHaveProperty('min');
    expect(
      toFields([{ label: 'Note', kind: 'text', required: false, min: '3' }])[0]
    ).not.toHaveProperty('min');
  });
});

describe('describe helpers', () => {
  it('describes entity types and fields', () => {
    expect(describeEntityTypes([])).toBe('Any entity');
    expect(describeEntityTypes(['product', 'brand'])).toBe('product, brand');
    expect(describeFields([])).toBe('None');
    expect(describeFields(toFields([quantity]))).toBe('Quantity');
  });
});
