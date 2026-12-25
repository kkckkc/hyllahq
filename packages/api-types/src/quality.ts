/** Pure rules of quality scoring, shared by the server and the web app. */

export const criterionKinds = [
  'completeness',
  'text_length',
  'image_count',
  'asset_requirements',
  'spelling',
  'rule_warnings',
  'translations_current'
] as const;

export type CriterionKind = (typeof criterionKinds)[number];

export const criterionKindLabels: Record<CriterionKind, string> = {
  completeness: 'Completeness',
  text_length: 'Text length',
  image_count: 'Number of images',
  asset_requirements: 'Required assets',
  spelling: 'Spelling',
  rule_warnings: 'No rule warnings',
  translations_current: 'Translations up to date'
};

/**
 * The weighted share of the criteria that are passed, as a whole percentage. A criterion with a
 * null fraction could not be judged and does not count; null when none could be.
 */
export const qualityScore = (
  results: readonly { weight: number; fraction: number | null }[]
): number | null => {
  let weights = 0;
  let passed = 0;
  for (const { weight, fraction } of results) {
    if (fraction === null) continue;
    weights += weight;
    passed += weight * fraction;
  }
  // The margin keeps rounding errors from turning a full score into 99
  return weights === 0 ? null : Math.floor((passed / weights) * 100 + 1e-9);
};

export const countWords = (text: string) => text.split(/\s+/).filter(word => word !== '').length;

const entities: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'"
};

/** The text of rich text: blocks end a line, other tags vanish so that words stay whole. */
export const plainText = (markup: string): string =>
  markup
    .replace(/<(br|\/(p|div|li|h[1-6]|tr|td|th|blockquote|ul|ol|table))\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name: string) => {
      if (name.startsWith('#')) {
        const code =
          name[1]?.toLowerCase() === 'x'
            ? Number.parseInt(name.slice(2), 16)
            : Number(name.slice(1));
        return code <= 0x10ffff ? String.fromCodePoint(code) : match;
      }
      return entities[name.toLowerCase()] ?? match;
    })
    .replace(/\n{2,}/g, '\n')
    .trim();
