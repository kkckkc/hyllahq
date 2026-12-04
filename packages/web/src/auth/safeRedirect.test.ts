import { describe, expect, it } from 'vitest';
import { safeRedirect } from './safeRedirect';

describe('safeRedirect', () => {
  it('keeps paths within the app', () => {
    expect(safeRedirect('/products?page=2#top')).toBe('/products?page=2#top');
  });

  it.each([
    undefined,
    '',
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    '/.//evil.example',
    '/login?redirect=/x'
  ])('replaces %s with the home page', target => {
    expect(safeRedirect(target)).toBe('/');
  });
});
