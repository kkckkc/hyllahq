import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addedFacetsKey,
  facetsOpenKey,
  hiddenFacetsKey,
  readFacetsOpen,
  readIds,
  SHARED_OPEN_KEY
} from './facetPreferences';

const stubStorage = (stored: Record<string, string>) =>
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored[key] ?? null });

const product = facetsOpenKey('default', 'product');
const brand = facetsOpenKey('default', 'brand');

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('whether the facet panel is shown', () => {
  it('starts shown', () => {
    stubStorage({});
    expect(readFacetsOpen(product)).toBe(true);
  });

  it('is remembered per record type', () => {
    stubStorage({ [product]: 'false' });
    expect(readFacetsOpen(product)).toBe(false);
    expect(readFacetsOpen(brand)).toBe(true);
  });

  it('falls back to what was once chosen for all record types', () => {
    stubStorage({ [SHARED_OPEN_KEY]: 'false', [product]: 'true' });
    expect(readFacetsOpen(product)).toBe(true);
    expect(readFacetsOpen(brand)).toBe(false);
  });

  it('is shown when storage is broken or off limits', () => {
    stubStorage({ [product]: '{' });
    expect(readFacetsOpen(product)).toBe(true);
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      }
    });
    expect(readFacetsOpen(product)).toBe(true);
  });
});

describe('the facets chosen', () => {
  const added = addedFacetsKey('default', 'product');
  const hidden = hiddenFacetsKey('default', 'product');

  it('keeps added and hidden ones apart, per record type', () => {
    stubStorage({ [added]: '["colour"]', [hidden]: '["category"]' });
    expect(readIds(added)).toEqual(['colour']);
    expect(readIds(hidden)).toEqual(['category']);
    expect(readIds(addedFacetsKey('default', 'brand'))).toEqual([]);
  });

  it('drops what is not an id', () => {
    stubStorage({ [added]: '["colour", 3, null]', [hidden]: '{"a":1}' });
    expect(readIds(added)).toEqual(['colour']);
    expect(readIds(hidden)).toEqual([]);
  });
});
