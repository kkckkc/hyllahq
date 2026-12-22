import { describe, expect, it } from 'vitest';
import { hueOf, initialsOf } from './actorAvatar';

describe('initialsOf', () => {
  it('takes the first letters of the first two words', () => {
    expect(initialsOf('anna lindqvist')).toBe('AL');
    expect(initialsOf('  Erik   S.  Berg ')).toBe('ES');
    expect(initialsOf('Alpinex')).toBe('A');
    expect(initialsOf('')).toBe('');
  });
});

describe('hueOf', () => {
  it('is stable and within a colour wheel', () => {
    expect(hueOf('Anna L.')).toBe(hueOf('Anna L.'));
    expect(hueOf('Anna L.')).toBeGreaterThanOrEqual(0);
    expect(hueOf('Anna L.')).toBeLessThan(360);
  });
});
