import { describe, expect, it } from 'vitest';
import { checkIdentifier } from './identifierDraft';

const existing = [{ system: 'gtin', id: '123' }];

describe('checkIdentifier', () => {
  it('trims and accepts a new identifier', () => {
    expect(checkIdentifier({ system: ' erp ', identifier: ' 9 ' }, existing)).toEqual({
      ok: true,
      system: 'erp',
      identifier: '9'
    });
  });

  it('rejects blanks and over-long values', () => {
    expect(checkIdentifier({ system: ' ', identifier: '1' }, existing).ok).toBe(false);
    expect(checkIdentifier({ system: 'a', identifier: '' }, existing).ok).toBe(false);
    expect(checkIdentifier({ system: 'a'.repeat(65), identifier: '1' }, existing).ok).toBe(false);
    expect(checkIdentifier({ system: 'a', identifier: '1'.repeat(257) }, existing).ok).toBe(false);
  });

  it('rejects a duplicate on the record unless it is the one being edited', () => {
    expect(checkIdentifier({ system: 'gtin', identifier: '123' }, existing).ok).toBe(false);
    expect(checkIdentifier({ system: 'gtin', identifier: '123' }, existing, existing[0]).ok).toBe(
      true
    );
  });
});
