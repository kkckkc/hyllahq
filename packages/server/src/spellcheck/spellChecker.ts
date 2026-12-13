export type Misspelling = { word: string; suggestions: string[] };

export type SpellCheckResult =
  /** The checker does not know the language, which is not the same as finding no errors */
  { status: 'unsupported' } | { status: 'checked'; issues: Misspelling[] };

export type SpellChecker = {
  /** `none`, `languagetool` or `<plugin>.<code>`; results are cached under it */
  code: string;
  /** Checks plain text written in the language of a locale. Throws when it cannot be reached. */
  check(text: string, locale: string, signal?: AbortSignal): Promise<SpellCheckResult>;
};
