import { describe, expect, it } from 'vitest';
import { shownIdentifier } from './shownIdentifier';

describe('shownIdentifier', () => {
  it('prefers the identifier to the id', () => {
    expect(shownIdentifier({ id: 'id-1', identifier: 'SKU-1' }, 'Chair')).toBe('SKU-1');
    expect(shownIdentifier({ id: 'id-1' }, 'Chair')).toBe('id-1');
  });

  it('does not repeat the title', () => {
    expect(shownIdentifier({ id: 'id-1', identifier: 'SKU-1' }, 'SKU-1')).toBe('id-1');
  });
});
