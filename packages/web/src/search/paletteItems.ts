/** A `>` in front limits the palette to actions. */
export const parsePaletteQuery = (query: string) => {
  const trimmed = query.trim();
  const actionsOnly = trimmed.startsWith('>');
  return { actionsOnly, text: actionsOnly ? trimmed.slice(1).trim() : trimmed };
};

/** Whether every word of the text is in the label or the keywords, ignoring case. */
export const matchesText = (text: string, label: string, keywords = '') => {
  const haystack = `${label} ${keywords}`.toLocaleLowerCase();
  return text
    .toLocaleLowerCase()
    .split(/\s+/)
    .every(word => haystack.includes(word));
};

/** The entries the text matches, those whose label starts with it first. */
export const filterByText = <T extends { label: string; keywords?: string }>(
  entries: readonly T[],
  text: string
) => {
  const start = text.toLocaleLowerCase();
  const rank = ({ label }: T) => (label.toLocaleLowerCase().startsWith(start) ? 0 : 1);
  return entries
    .filter(entry => matchesText(text, entry.label, entry.keywords))
    .toSorted((a, b) => rank(a) - rank(b));
};
