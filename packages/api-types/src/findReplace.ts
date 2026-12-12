export type FindReplaceOptions = {
  matchCase?: boolean;
  wholeValue?: boolean;
};

/** Replaces text in the given value; null when nothing matches. */
export const findReplace = (
  value: string,
  find: string,
  replace: string,
  { matchCase = false, wholeValue = false }: FindReplaceOptions = {}
): string | null => {
  if (find === '') return null;
  const escaped = find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(wholeValue ? `^${escaped}$` : escaped, matchCase ? 'g' : 'gi');
  const result = value.replace(pattern, () => replace);
  return result === value ? null : result;
};

/** A tag or comment, kept as a group so that splitting on it keeps it. */
const MARKUP = /(<!--[\s\S]*?-->|<\/?[a-zA-Z](?:"[^"]*"|'[^']*'|[^'">])*>)/;

/**
 * `findReplace` for rich text: only the text between tags is searched, so markup is never broken.
 * With `wholeValue`, the value must be that one run of text.
 */
export const findReplaceRichText = (
  value: string,
  find: string,
  replace: string,
  options: FindReplaceOptions = {}
): string | null => {
  const parts = value.split(MARKUP);
  // Odd parts are the markup
  const texts = parts.filter((part, index) => index % 2 === 0 && part !== '');
  if (options.wholeValue && texts.length !== 1) return null;
  const result = parts
    .map((part, index) =>
      index % 2 === 0 ? (findReplace(part, find, replace, options) ?? part) : part
    )
    .join('');
  return result === value ? null : result;
};
