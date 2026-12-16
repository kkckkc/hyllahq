/** The most characters typed after `@` that are still taken as the start of a name. */
const MAX_QUERY = 40;

/** The name being typed after an `@` that ends at the caret, and where the `@` is. */
export const mentionQuery = (text: string, caret: number) => {
  const before = text.slice(0, caret);
  const start = before.lastIndexOf('@');
  if (start === -1 || (start > 0 && !/\s/.test(before[start - 1]!))) return null;
  const query = before.slice(start + 1);
  return query.length > MAX_QUERY || query.includes('\n') || query.startsWith(' ')
    ? null
    : { start, query };
};

/** Writes the picked name in place of what was typed, and says where the caret goes. */
export const insertMention = (text: string, start: number, caret: number, name: string) => {
  const inserted = `@${name} `;
  return {
    text: text.slice(0, start) + inserted + text.slice(caret),
    caret: start + inserted.length
  };
};

/** The picked people who are still named in the text. */
export const mentionedIn = (text: string, picked: readonly { id: string; name: string }[]) => [
  ...new Set(picked.filter(person => text.includes(`@${person.name}`)).map(person => person.id))
];

/** The text cut into what mentions someone and what does not. */
export const mentionSegments = (body: string, names: readonly string[]) => {
  const segments: { text: string; mention: boolean }[] = [];
  // The longest name first, so that `@Anna Berg` is not read as `@Anna`
  const tags = names.map(name => `@${name}`).toSorted((a, b) => b.length - a.length);
  let plain = '';
  let index = 0;
  while (index < body.length) {
    const tag = tags.find(candidate => body.startsWith(candidate, index));
    if (tag === undefined) {
      plain += body[index];
      index += 1;
      continue;
    }
    if (plain !== '') segments.push({ text: plain, mention: false });
    plain = '';
    segments.push({ text: tag, mention: true });
    index += tag.length;
  }
  if (plain !== '') segments.push({ text: plain, mention: false });
  return segments;
};
