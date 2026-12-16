import { describe, expect, it, vi } from 'vitest';
import { loadSpellCheckConfig } from '../config';
import { createLanguageToolSpellChecker, languageToolLanguage } from './languageToolSpellChecker';
import type { SpellCheckResult } from './spellChecker';
import { createSpellChecker, registerSpellChecker } from './spellCheckerRegistry';

const languages = [
  { code: 'en', longCode: 'en' },
  { code: 'en', longCode: 'en-US' },
  { code: 'en', longCode: 'en-GB' },
  { code: 'de', longCode: 'de-DE' },
  { code: 'sv', longCode: 'sv' }
];

describe('languageToolLanguage', () => {
  it.each([
    ['en', 'en-US'],
    ['en_GB', 'en-GB'],
    ['en-ZW', 'en-US'],
    ['de', 'de-DE'],
    ['sv_SE', 'sv'],
    ['fi_FI', null]
  ])('maps %s to %s', (locale, expected) => {
    expect(languageToolLanguage(locale, languages)).toBe(expected);
  });
});

describe('LanguageTool checker', () => {
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  it('reports misspellings only', async () => {
    const fetcher = vi.fn<typeof fetch>(async url =>
      String(url).endsWith('/languages')
        ? answer(languages)
        : answer({
            matches: [
              {
                offset: 2,
                length: 5,
                replacements: [{ value: 'shirt' }],
                rule: { issueType: 'misspelling' }
              },
              { offset: 0, length: 1, replacements: [], rule: { issueType: 'grammar' } }
            ]
          })
    );
    const checker = createLanguageToolSpellChecker({
      url: 'http://lt',
      timeoutMs: 1000,
      fetch: fetcher
    });
    expect(await checker.check('A shrit', 'en')).toEqual({
      status: 'checked',
      issues: [{ word: 'shrit', suggestions: ['shirt'] }]
    });
    expect(String(fetcher.mock.calls[1]![1]?.body)).toBe('text=A+shrit&language=en-US');
    expect(await checker.check('Paita', 'fi')).toEqual({ status: 'unsupported' });
  });

  it('throws when the server fails', async () => {
    const checker = createLanguageToolSpellChecker({
      url: 'http://lt',
      timeoutMs: 1000,
      fetch: async () => answer({}, 503)
    });
    await expect(checker.check('text', 'en')).rejects.toThrow('503');
  });

  it('says a text is too long when the server refuses its size', async () => {
    const checker = createLanguageToolSpellChecker({
      url: 'http://lt',
      timeoutMs: 1000,
      fetch: async (url: string | URL | Request) =>
        String(url).endsWith('/languages')
          ? answer([{ code: 'en', longCode: 'en-US' }])
          : answer({}, 413)
    });
    expect(await checker.check('long text', 'en')).toEqual({ status: 'too_long' });
  });
});

describe('configuration', () => {
  it('checks nothing by default', async () => {
    const checker = createSpellChecker(loadSpellCheckConfig({}));
    expect(checker.code).toBe('none');
    expect(await checker.check('anything', 'en')).toEqual({ status: 'unsupported' });
  });

  it('needs a URL for LanguageTool', () => {
    expect(() => loadSpellCheckConfig({ SPELLCHECK_PROVIDER: 'languagetool' })).toThrow(
      'LANGUAGETOOL_URL'
    );
    const config = loadSpellCheckConfig({
      SPELLCHECK_PROVIDER: 'languagetool',
      LANGUAGETOOL_URL: 'http://localhost:8010/'
    });
    expect(config.languageTool?.url).toBe('http://localhost:8010');
  });

  it('refuses an unknown provider and knows registered ones', () => {
    expect(() => createSpellChecker({ provider: 'nope' })).toThrow('Unknown SPELLCHECK_PROVIDER');
    registerSpellChecker('acme', 'words', () => ({
      check: async () => ({ status: 'checked', issues: [] })
    }));
    expect(createSpellChecker({ provider: 'acme.words' }).code).toBe('acme.words');
  });

  it('keeps the check method and its instance for class-based checkers', async () => {
    class WordListChecker {
      #known = new Set(['shirt']);

      async check(text: string): Promise<SpellCheckResult> {
        const issues = text
          .split(/\s+/)
          .filter(word => !this.#known.has(word))
          .map(word => ({ word, suggestions: [] }));
        return { status: 'checked', issues };
      }
    }
    registerSpellChecker('acme', 'wordlist', () => new WordListChecker());
    const checker = createSpellChecker({ provider: 'acme.wordlist' });
    expect(checker.code).toBe('acme.wordlist');
    expect(await checker.check('shirt shrit', 'en')).toEqual({
      status: 'checked',
      issues: [{ word: 'shrit', suggestions: [] }]
    });
  });
});
