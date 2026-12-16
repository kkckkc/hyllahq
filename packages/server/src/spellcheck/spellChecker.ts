export type Misspelling = { word: string; suggestions: string[] };

export type SpellCheckResult =
  /** The checker does not know the language, which is not the same as finding no errors */
  | { status: 'unsupported' }
  /** The checker refused the text for its size; other texts can still be checked */
  | { status: 'too_long' }
  | { status: 'checked'; issues: Misspelling[] };

export type SpellChecker = {
  /** `none`, `languagetool` or `<plugin>.<code>`; results are cached under it */
  code: string;
  /** Checks plain text written in the language of a locale. Throws only when the checker cannot be
   * reached or fails, which is retried later; a text it refuses for its size is `too_long`. */
  check(text: string, locale: string, signal?: AbortSignal): Promise<SpellCheckResult>;
};
