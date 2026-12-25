import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addedFacetsKey,
  facetsDockedKey,
  hiddenFacetsKey,
  readFacetsDocked,
  readIds,
  SHARED_DOCKED_KEY
} from './facetPreferences';

const stubStorage = (stored: Record<string, string>) =>
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored[key] ?? null });

const product = facetsDockedKey('default', 'product');
const brand = facetsDockedKey('default', 'brand');

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('whether the filters are docked', () => {
  it('starts undocked', () => {
    stubStorage({});
    expect(readFacetsDocked(product)).toBe(false);
  });

  it('is remembered per record type', () => {
    stubStorage({ [product]: 'true' });
    expect(readFacetsDocked(product)).toBe(true);
    expect(readFacetsDocked(brand)).toBe(false);
  });

  it('keeps what was chosen when the filters were only a sidebar', () => {
    stubStorage({ 'hyllahq.catalog.facetsOpen.default.product': 'true' });
    expect(readFacetsDocked(product)).toBe(true);
  });

  it('falls back to what was once chosen for all record types', () => {
    stubStorage({ [SHARED_DOCKED_KEY]: 'true', [product]: 'false' });
    expect(readFacetsDocked(product)).toBe(false);
    expect(readFacetsDocked(brand)).toBe(true);
    stubStorage({ [SHARED_DOCKED_KEY]: 'false' });
    expect(readFacetsDocked(brand)).toBe(false);
  });

  it('is undocked when storage is broken or off limits', () => {
    stubStorage({ [product]: '{' });
    expect(readFacetsDocked(product)).toBe(false);
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      }
    });
    expect(readFacetsDocked(product)).toBe(false);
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
