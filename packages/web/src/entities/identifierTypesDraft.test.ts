import { describe, expect, it } from 'vitest';
import {
  identifierTypeChanges,
  identifierTypesChanged,
  samePrimaryIdentifier
} from './identifierTypesDraft';

const erp = { code: 'erp', label: 'ERP', format: 'text' } as const;
const gtin = { code: 'gtin', label: 'GTIN', format: 'gtin' } as const;

describe('identifierTypeChanges', () => {
  it('is empty without a draft', () => {
    expect(identifierTypesChanged([erp], null)).toBe(false);
  });

  it('is empty when the draft is the saved list', () => {
    expect(identifierTypesChanged([erp, gtin], [gtin, erp])).toBe(false);
  });

  it('finds added, changed and removed types', () => {
    expect(
      identifierTypeChanges([erp, gtin], [{ ...erp, label: 'ERP number' }, { ...gtin }].slice(0, 1))
    ).toEqual({ create: [], update: [{ ...erp, label: 'ERP number' }], remove: ['gtin'] });
    expect(identifierTypeChanges([erp], [erp, gtin])).toEqual({
      create: [gtin],
      update: [],
      remove: []
    });
  });

  it('treats a removed and added type of the same code as a change', () => {
    expect(identifierTypeChanges([erp], [{ ...erp, format: 'digits' }])).toEqual({
      create: [],
      update: [{ ...erp, format: 'digits' }],
      remove: []
    });
  });
});

describe('samePrimaryIdentifier', () => {
  it('compares what is chosen', () => {
    const attribute = { kind: 'attribute', attribute_id: 'a' } as const;
    const type = { kind: 'identifier_type', code: 'erp' } as const;
    expect(samePrimaryIdentifier(null, null)).toBe(true);
    expect(samePrimaryIdentifier(null, type)).toBe(false);
    expect(samePrimaryIdentifier(attribute, { ...attribute })).toBe(true);
    expect(samePrimaryIdentifier(attribute, type)).toBe(false);
    expect(samePrimaryIdentifier(type, { kind: 'identifier_type', code: 'gtin' })).toBe(false);
  });
});
