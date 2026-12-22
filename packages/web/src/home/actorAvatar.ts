/** Up to two initials of a name. */
export const initialsOf = (name: string) =>
  [...name.split(/\s+/).filter(part => part !== '')]
    .slice(0, 2)
    .map(part => [...part][0]?.toUpperCase() ?? '')
    .join('');

/** A stable hue per name, so the same person always gets the same colour. */
export const hueOf = (name: string) =>
  [...name].reduce((sum, char) => (sum * 31 + (char.codePointAt(0) ?? 0)) % 360, 7);
