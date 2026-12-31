import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lastSearch, rememberSearch } from './lastSearch';

const stored = new Map<string, string>();

beforeEach(() => {
  stored.clear();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value)
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('lastSearch', () => {
  it('is what was last kept, for each page on its own', () => {
    rememberSearch('web', { tab: 'targets' });
    rememberSearch('web', { tab: 'products' });
    rememberSearch('print', {});
    expect(lastSearch('web')).toEqual({ tab: 'products' });
    expect(lastSearch('print')).toEqual({});
    expect(lastSearch('outlet')).toBeNull();
  });

  it('is nothing when what is stored cannot be used, or there is no storage', () => {
    stored.set('hyllahq.lastSearch.web', '{');
    expect(lastSearch('web')).toBeNull();
    stored.set('hyllahq.lastSearch.web', '[1]');
    expect(lastSearch('web')).toBeNull();
    vi.stubGlobal('sessionStorage', undefined);
    rememberSearch('web', {});
    expect(lastSearch('web')).toBeNull();
  });
});
