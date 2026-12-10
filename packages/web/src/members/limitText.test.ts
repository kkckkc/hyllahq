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

  it('adds the limit to the role', () => {
    expect(roleWithLimit('Editor', { locales: ['sv-SE'] })).toBe('Editor (sv-SE)');
    expect(roleWithLimit('Editor', {})).toBe('Editor');
  });
});
