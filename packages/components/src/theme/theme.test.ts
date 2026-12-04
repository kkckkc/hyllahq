import { describe, expect, it } from 'vitest';
import { parsePreference, resolveTheme } from './theme';

describe('parsePreference', () => {
  it('keeps an explicit theme', () => {
    expect(parsePreference('light')).toBe('light');
    expect(parsePreference('dark')).toBe('dark');
  });

  it('follows the system for anything else', () => {
    expect(parsePreference(null)).toBe('system');
    expect(parsePreference('system')).toBe('system');
    expect(parsePreference('purple')).toBe('system');
  });
});

describe('resolveTheme', () => {
  it('uses the explicit preference over the system', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('follows the system preference', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });
});
