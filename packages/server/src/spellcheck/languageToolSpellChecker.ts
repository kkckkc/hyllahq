import type { SpellChecker } from './spellChecker';

type Language = { code: string; longCode: string };

type Match = {
  offset: number;
  length: number;
  replacements: { value: string }[];
  rule: { issueType?: string };
};

const MAX_SUGGESTIONS = 5;

/** LanguageTool answers this when a text is above its size limit. */
const PAYLOAD_TOO_LARGE = 413;

class LanguageToolError extends Error {
  constructor(readonly status: number) {
    super(`LanguageTool answered ${status}`);
  }
}

/** Spelling needs a variant for these, so a locale without a region is given one. */
const defaultVariants: Record<string, string> = { en: 'en-US', de: 'de-DE', pt: 'pt-PT' };

/** The LanguageTool language of a locale such as `sv_SE` or `en-GB`; null when it has none. */
export const languageToolLanguage = (
  locale: string,
  languages: readonly Language[]
): string | null => {
  const wanted = locale.replaceAll('_', '-').toLowerCase();
  const language = wanted.split('-')[0]!;
  const exact = (code: string) =>
    languages.find(candidate => candidate.longCode.toLowerCase() === code.toLowerCase())?.longCode;
  const fallback = defaultVariants[language];
  return (
    (wanted === language ? undefined : exact(wanted)) ??
    (fallback === undefined ? undefined : exact(fallback)) ??
    exact(language) ??
    languages.find(candidate => candidate.code.toLowerCase() === language)?.longCode ??
    null
  );
};

export type LanguageToolOptions = {
  url: string;
  timeoutMs: number;
  fetch?: typeof fetch;
};

/** Checks spelling with a LanguageTool server; its grammar and style findings are left out. */
export const createLanguageToolSpellChecker = (options: LanguageToolOptions): SpellChecker => {
  const request = async (path: string, init: RequestInit, signal?: AbortSignal) => {
    const timeout = AbortSignal.timeout(options.timeoutMs);
    const response = await (options.fetch ?? fetch)(`${options.url}/v2/${path}`, {
      ...init,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    });
    if (!response.ok) throw new LanguageToolError(response.status);
    return response.json();
  };

  let languages: Language[] | undefined;

  return {
    code: 'languagetool',
    check: async (text, locale, signal) => {
      languages ??= (await request('languages', {}, signal)) as Language[];
      const language = languageToolLanguage(locale, languages);
      if (language === null) return { status: 'unsupported' };
      let matches: Match[];
      try {
        ({ matches } = (await request(
          'check',
          { method: 'POST', body: new URLSearchParams({ text, language }) },
          signal
        )) as { matches: Match[] });
      } catch (error) {
        if (error instanceof LanguageToolError && error.status === PAYLOAD_TOO_LARGE) {
          return { status: 'too_long' };
        }
        throw error;
      }
      // Offsets count UTF-16 units, as string indexes do
      return {
        status: 'checked',
        issues: matches
          .filter(match => match.rule.issueType === 'misspelling')
          .map(match => ({
            word: text.slice(match.offset, match.offset + match.length),
            suggestions: match.replacements.slice(0, MAX_SUGGESTIONS).map(r => r.value)
          }))
      };
    }
  };
};
