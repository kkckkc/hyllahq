/** Deterministic likeness of two categories by their names and places, from 0 to 1. */

export type Placed = {
  /** The labels from the root down to the category. */
  path: string[];
  /** The labels of the categories under the same parent, itself excluded. */
  siblings: string[];
};

const STOP = new Set(['and', 'the', 'of', 'for', 'other', 'och']);

/** The words of a label, lower case, with a plural s taken off. */
export const words = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(word => word !== '' && !STOP.has(word))
      .map(word => (word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word))
  );

/** Dice's coefficient: how much of two sets is shared. */
const overlap = (a: Set<string>, b: Set<string>) => {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared++;
  return (2 * shared) / (a.size + b.size);
};

/** A category with its words taken once, to compare against many others. */
export const profile = ({ path, siblings }: Placed) => ({
  name: words(path.at(-1) ?? ''),
  above: words(path.slice(0, -1).join(' ')),
  siblings: new Set(siblings.map(label => label.toLowerCase()))
});
export type Profile = ReturnType<typeof profile>;

export const similarity = (a: Profile, b: Profile) =>
  0.6 * overlap(a.name, b.name) +
  0.25 * overlap(a.above, b.above) +
  0.15 * overlap(a.siblings, b.siblings);
