import { afterEach, describe, expect, it, vi } from 'vitest';
import { COLLAPSED_KEY, readCollapsed, setSidebarCollapsed } from './useSidebarCollapsed';

const stubStorage = (setItem?: () => void) => {
  const items = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    setItem:
      setItem ??
      ((key: string, value: string) => {
        items.set(key, value);
      })
  });
  return items;
};

describe('sidebar collapsed state', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is expanded when nothing is stored', () => {
    stubStorage();
    expect(readCollapsed()).toBe(false);
  });

  it('remembers the state', () => {
    const items = stubStorage();
    setSidebarCollapsed(true);
    expect(items.get(COLLAPSED_KEY)).toBe('true');
    expect(readCollapsed()).toBe(true);
    setSidebarCollapsed(false);
    expect(readCollapsed()).toBe(false);
  });

  it('still toggles when storage throws', () => {
    stubStorage(() => {
      throw new Error('full');
    });
    expect(() => setSidebarCollapsed(true)).not.toThrow();
  });

  it('is expanded when storage is off limits', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      }
    });
    expect(readCollapsed()).toBe(false);
  });
});
