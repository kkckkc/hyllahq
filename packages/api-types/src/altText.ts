/** The alt text of an image by locale. */
export type AltByLocale = Readonly<Record<string, string>>;

export type ResolvedAlt = {
  text: string;
  /** The locale the text is from: the one asked for, or one of its fallbacks */
  locale: string;
  /** Whether it is the text of the link or the default of the asset */
  source: 'link' | 'asset';
};

/**
 * The alt text an image link has in a locale. The locale comes first: for the locale and then each
 * of its fallbacks in turn, the text of the link wins over the default of the asset. A default in
 * the locale asked for is therefore used before the text the link has in a fallback locale, so
 * that a locale that counts as having alt text never shows that of another.
 */
export const resolveAlt = (
  own: AltByLocale,
  defaults: AltByLocale,
  locale: string,
  fallbacks: readonly string[]
): ResolvedAlt | null => {
  for (const code of [locale, ...fallbacks]) {
    for (const [source, texts] of [
      ['link', own],
      ['asset', defaults]
    ] as const) {
      const text = texts[code];
      if (text !== undefined && text.trim() !== '') return { text, locale: code, source };
    }
  }
  return null;
};
