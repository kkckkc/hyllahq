/** Texts longer than this are compared word by word rather than character by character. */
const BY_WORDS_OVER = 300;

/** The least alike a source may be to be suggested, in percent. */
export const MIN_MATCH_SCORE = 70;

const ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'"
};

/** The text a reader sees: markup is dropped, common entities read and white space collapsed. */
export const plainText = (markup: string) =>
  markup
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (_, name: string) => ENTITIES[name]!)
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();

/** A source as texts are compared: what is read, in lower case. */
export const normalizeText = (markup: string) => plainText(markup).toLowerCase();

/** The fewest additions, removals and replacements that turn one into the other. */
const editDistance = (a: readonly string[], b: readonly string[]) => {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current.push(
        Math.min(
          previous[j]! + 1,
          current[j - 1]! + 1,
          previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)
        )
      );
    }
    previous = current;
  }
  return previous[b.length]!;
};

const unitsOf = (text: string, byWords: boolean) => (byWords ? text.split(' ') : [...text]);

/**
 * How alike two sources are, in percent. Only identical sources score 100; those that differ in
 * nothing but case, spacing or markup score 99.
 */
export const matchScore = (source: string, earlier: string) => {
  if (source === earlier) return 100;
  const a = normalizeText(source);
  const b = normalizeText(earlier);
  const byWords = Math.max(a.length, b.length) > BY_WORDS_OVER;
  const first = unitsOf(a, byWords);
  const second = unitsOf(b, byWords);
  const longest = Math.max(first.length, second.length);
  // Too unlike in length to reach the least score, so not worth comparing
  if (Math.min(first.length, second.length) * 100 < longest * MIN_MATCH_SCORE) return 0;
  return Math.min(99, Math.floor((1 - editDistance(first, second) / longest) * 100));
};
