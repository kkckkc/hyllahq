import { plainText } from '../translationMemory/score';

type Term = { locale: string; term: string; translation: string | null };

const WORD = /[\p{L}\p{M}\p{N}]/u;

/** Whether the term stands on its own at the position, not as part of a longer word. */
const isWholeWord = (text: string, term: string, start: number) => {
  const end = start + term.length;
  return (
    !(WORD.test(term[0]!) && WORD.test(text[start - 1] ?? '')) &&
    !(WORD.test(term.at(-1)!) && WORD.test(text[end] ?? ''))
  );
};

/**
 * The terms found in a source text, in the order they appear. Case is ignored and markup is not
 * read. Where terms overlap the longest wins, and a language's own entry replaces the one of
 * every language.
 */
export const matchTerms = <T extends Term>(markup: string, terms: readonly T[]): T[] => {
  const text = plainText(markup).toLowerCase();
  const byTerm = new Map<string, T>();
  for (const entry of terms) {
    const key = plainText(entry.term).toLowerCase();
    if (key !== '' && (entry.locale !== '' || !byTerm.has(key))) byTerm.set(key, entry);
  }
  const taken: [number, number][] = [];
  const found: { at: number; entry: T }[] = [];
  for (const [term, entry] of [...byTerm].sort(([a], [b]) => b.length - a.length)) {
    let first: number | null = null;
    for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + 1)) {
      const end = at + term.length;
      if (!isWholeWord(text, term, at)) continue;
      if (taken.some(([from, to]) => at < to && end > from)) continue;
      taken.push([at, end]);
      first ??= at;
    }
    if (first !== null) found.push({ at: first, entry });
  }
  return found.sort((a, b) => a.at - b.at).map(({ entry }) => entry);
};
