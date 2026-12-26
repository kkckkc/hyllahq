import { describe, expect, it } from 'vitest';
import {
  describeEntityTypes,
  describeFields,
  fieldProblem,
  toField,
  toFieldDraft
} from './relationTypeDraft';

const quantity = {
  label: 'Quantity',
  kind: 'integer' as const,
  required: true,
  min: '1'
};

describe('fieldProblem', () => {
  it('accepts a field with and without a minimum', () => {
    expect(fieldProblem('quantity', quantity, ['note'])).toBeNull();
    expect(fieldProblem('quantity', { ...quantity, min: '' }, [])).toBeNull();
  });

  it('rejects a code that another field has', () => {
    expect(fieldProblem('quantity', quantity, ['quantity'])).toMatch(/quantity/);
  });

  it('rejects a minimum that is not a number, for numeric fields only', () => {
    expect(fieldProblem('quantity', { ...quantity, min: 'abc' }, [])).toMatch(/minimum/);
    expect(fieldProblem('note', { ...quantity, kind: 'text', min: 'abc' }, [])).toBeNull();
  });
});

describe('toField', () => {
  it('trims the name and parses the minimum', () => {
    expect(toField('pack_size', { ...quantity, label: ' Pack size ' })).toEqual({
      key: 'pack_size',
      label: 'Pack size',
      kind: 'integer',
      required: true,
      min: 1
    });
  });

  it('leaves out an empty minimum and the minimum of other kinds', () => {
    expect(toField('quantity', { ...quantity, min: '' })).not.toHaveProperty('min');
    expect(toField('note', { ...quantity, kind: 'text' })).not.toHaveProperty('min');
  });

  it('gives a field back from its draft', () => {
    const field = toField('quantity', quantity);
    expect(toField(field.key, toFieldDraft(field))).toEqual(field);
  });
});

describe('describe helpers', () => {
  it('describes entity types and fields', () => {
    expect(describeEntityTypes([])).toBe('Any entity');
    expect(describeEntityTypes(['product', 'brand'])).toBe('product, brand');
    expect(describeFields([])).toBe('None');
    expect(describeFields([toField('quantity', quantity)])).toBe('Quantity');
  });
});
