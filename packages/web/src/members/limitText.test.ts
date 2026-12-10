import { describe, expect, it } from 'vitest';
import { limitText, roleWithLimit } from './limitText';

describe('limitText', () => {
  it('lists catalogs, then locales', () => {
    expect(limitText({ catalogs: ['sweden'], locales: ['sv-SE', 'da-DK'] })).toBe(
      'sweden; sv-SE; da-DK'
    );
    expect(limitText({ locales: ['sv-SE'] })).toBe('sv-SE');
    expect(limitText({})).toBe('');
  });

  it('lists attribute groups last, by name', () => {
    expect(
      limitText({ locales: ['sv-SE'], attribute_groups: ['g1'] }, id => (id === 'g1' ? 'copy' : id))
    ).toBe('sv-SE; copy');
  });

  it('adds the limit to the role', () => {
    expect(roleWithLimit('Editor', { locales: ['sv-SE'] })).toBe('Editor (sv-SE)');
    expect(roleWithLimit('Editor', {})).toBe('Editor');
  });
});
