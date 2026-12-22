import { describe, expect, it } from 'vitest';
import { identifierTypeCodeSchema, matchesIdentifierFormat } from './identifierTypes';

describe('identifier types', () => {
  it('checks the format of an identifier', () => {
    expect(matchesIdentifierFormat('text', 'A-1 b')).toBe(true);
    expect(matchesIdentifierFormat('digits', '0012')).toBe(true);
    expect(matchesIdentifierFormat('digits', '12a')).toBe(false);
    expect(matchesIdentifierFormat('gtin', '4006381333931')).toBe(true);
    expect(matchesIdentifierFormat('gtin', '4006381333932')).toBe(false);
  });

  it('takes the codes a system can have', () => {
    expect(identifierTypeCodeSchema.safeParse('supplier_sku-2').success).toBe(true);
    for (const code of ['', 'ERP', 'a b', 'a|b', 'x'.repeat(65)]) {
      expect(identifierTypeCodeSchema.safeParse(code).success).toBe(false);
    }
  });
});
