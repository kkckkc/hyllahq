import { describe, expect, it } from 'vitest';
import { fallbackCandidates, fallbackChainOf, localeCodeProblem } from './localeDraft';

describe('fallbackChainOf', () => {
  const locales = [
    { code: 'en', fallback_code: null },
    { code: 'sv-SE', fallback_code: 'en' },
    { code: 'sv-FI', fallback_code: 'sv-SE' }
  ];

  it('follows the fallbacks, nearest first', () => {
    expect(fallbackChainOf(locales, 'sv-FI')).toEqual(['sv-SE', 'en']);
    expect(fallbackChainOf(locales, 'en')).toEqual([]);
  });

  it('stops at a cycle', () => {
    const cyclic = [
      { code: 'a', fallback_code: 'b' },
      { code: 'b', fallback_code: 'a' }
    ];
    expect(fallbackChainOf(cyclic, 'a')).toEqual(['b']);
  });
});

describe('localeCodeProblem', () => {
  it('accepts language tags and an empty draft', () => {
    for (const code of ['', 'en', 'sv-SE', 'zh-Hant-TW'])
      expect(localeCodeProblem(code)).toBeNull();
  });

  it('explains a bad code', () => {
    for (const code of ['EN', 'sv_SE', 'e', '1a'])
      expect(localeCodeProblem(code)).toMatch(/language/);
  });
});

describe('fallbackCandidates', () => {
  const locales = [
    { code: 'en', fallback_code: null },
    { code: 'sv-SE', fallback_code: 'en' },
    { code: 'sv-FI', fallback_code: 'sv-SE' },
    { code: 'de', fallback_code: null }
  ];

  it('leaves out the locale and everything that falls back to it', () => {
    expect(fallbackCandidates(locales, 'en').map(l => l.code)).toEqual(['de']);
    expect(fallbackCandidates(locales, 'sv-SE').map(l => l.code)).toEqual(['en', 'de']);
  });

  it('offers every locale when creating a new one', () => {
    expect(fallbackCandidates(locales, '').length).toBe(4);
  });
});
