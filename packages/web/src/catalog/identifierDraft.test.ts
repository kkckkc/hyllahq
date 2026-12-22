import type { IdentifierType } from '@hyllahq/api-types/identifierTypes';
import { describe, expect, it } from 'vitest';
import { checkIdentifier } from './identifierDraft';

const types: IdentifierType[] = [
  { code: 'erp', label: 'ERP', format: 'text' },
  { code: 'plu', label: 'PLU', format: 'digits' },
  { code: 'gtin', label: 'GTIN', format: 'gtin' }
];
const existing = [{ system: 'erp', id: '123' }];
const check = (system: string, identifier: string, editing?: (typeof existing)[number]) =>
  checkIdentifier({ system, identifier }, types, existing, editing);

describe('checkIdentifier', () => {
  it('trims and accepts a new identifier', () => {
    expect(check('erp', ' 9 ')).toEqual({ ok: true, system: 'erp', identifier: '9' });
  });

  it('rejects blanks, undefined types and over-long values', () => {
    expect(check('', '1').ok).toBe(false);
    expect(check('sku', '1').ok).toBe(false);
    expect(check('erp', '').ok).toBe(false);
    expect(check('erp', '1'.repeat(257)).ok).toBe(false);
  });

  it('checks the format of the type', () => {
    expect(check('plu', '12a').ok).toBe(false);
    expect(check('plu', '12').ok).toBe(true);
    expect(check('gtin', '4006381333932').ok).toBe(false);
    expect(check('gtin', '4006381333931').ok).toBe(true);
  });

  it('rejects a duplicate on the record unless it is the one being edited', () => {
    expect(check('erp', '123').ok).toBe(false);
    expect(check('erp', '123', existing[0]).ok).toBe(true);
  });
});
