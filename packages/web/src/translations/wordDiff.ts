/** A run of text in a diff: kept, only in the new text, or only in the old one. */
export type DiffPart = { kind: 'same' | 'added' | 'removed'; text: string };

/** Words with the space after them, so that joining the parts gives back the text. */
const tokens = (text: string) => text.match(/\s+|[^\s]+/g) ?? [];

/** Above this many tokens on both sides together the diff marks the whole text as changed. */
const MAX_TOKENS = 2000;

/**
 * What changed between two texts, word by word: the longest run of words they share is kept and
 * the rest is marked as removed or added. Neighbouring parts of the same kind are merged.
 */
export const wordDiff = (before: string, after: string): DiffPart[] => {
  const a = tokens(before);
  const b = tokens(after);
  const parts: DiffPart[] = [];
  const push = (kind: DiffPart['kind'], text: string) => {
    if (text === '') return;
    const last = parts.at(-1);
    if (last?.kind === kind) last.text += text;
    else parts.push({ kind, text });
  };

  if (a.length + b.length > MAX_TOKENS) {
    push('removed', before);
    push('added', after);
    return parts;
  }

  // lengths[i][j] is the longest common run of a[i..] and b[j..]
  const lengths = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0)
  );
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i]![j] =
        a[i] === b[j]
          ? lengths[i + 1]![j + 1]! + 1
          : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!);
    }
  }

  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push('same', a[i]!);
      i++;
      j++;
    } else if (lengths[i + 1]![j]! >= lengths[i]![j + 1]!) {
      push('removed', a[i]!);
      i++;
    } else {
      push('added', b[j]!);
      j++;
    }
  }
  push('removed', a.slice(i).join(''));
  push('added', b.slice(j).join(''));
  return parts;
};
