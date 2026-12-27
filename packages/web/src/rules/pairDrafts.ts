import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { lookedUp, pairKey, pairSourceOf } from '@hyllahq/api-types/ruleMap';
import type { RuleAction, RuleDraft as UnfinishedRule } from '@hyllahq/api-types/rulesContract';
import { changeFromDraft, draftFromValue, type ValueDraft } from '../catalog/valueDraft';

/** One row of a table while it is filled in; a side is null until something is typed in it. */
export type PairDraft = { key: number; from: ValueDraft | null; to: ValueDraft | null };

export type Pair = Extract<RuleAction, { kind: 'map' }>['pairs'][number];
type UnfinishedPair = NonNullable<UnfinishedRule['actions'][number]['pairs']>[number];

/** What a draft stands for as the input shows it, or undefined for nothing. */
export const valueOfDraft = (attribute: Attribute, draft: ValueDraft | null): unknown => {
  const change = changeFromDraft(attribute, draft ?? draftFromValue(attribute, undefined));
  return change.action === 'set' ? change.value : undefined;
};

const nextKey = (pairs: readonly PairDraft[]) => Math.max(-1, ...pairs.map(({ key }) => key)) + 1;

export const pairDraftsOf = (
  pairs: readonly UnfinishedPair[],
  source: Attribute | undefined,
  target: Attribute | undefined
): PairDraft[] =>
  pairs.map(({ from, to }, key) => ({
    key,
    from: source && from !== undefined ? draftFromValue(pairSourceOf(source), from) : null,
    to: target && to !== undefined ? draftFromValue(target, to) : null
  }));

/** The rows as they stand, without those that are blank on both sides. */
export const unfinishedPairsOf = (
  pairs: readonly PairDraft[],
  source: Attribute | undefined,
  target: Attribute | undefined
): UnfinishedPair[] =>
  pairs.flatMap(pair => {
    const from = source && valueOfDraft(pairSourceOf(source), pair.from);
    const to = target && valueOfDraft(target, pair.to);
    return from === undefined && to === undefined
      ? []
      : [{ ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) }];
  });

const isWhole = ({ from, to }: UnfinishedPair) => lookedUp(from).length > 0 && to !== undefined;

/** What keeps the rows from being a table: how many lack a side, and the values given twice. */
export const pairProblems = (
  pairs: readonly PairDraft[],
  source: Attribute,
  target: Attribute
): { unfinished: number; repeated: Set<number> } => {
  const seen = new Map<string, number>();
  const repeated = new Set<number>();
  for (const { key, from } of pairs) {
    const value = pairKey(valueOfDraft(pairSourceOf(source), from));
    const first = seen.get(value);
    if (value === '') continue;
    if (first === undefined) seen.set(value, key);
    else repeated.add(first).add(key);
  }
  const unfinished = unfinishedPairsOf(pairs, source, target).filter(pair => !isWhole(pair)).length;
  return { unfinished, repeated };
};

/** The table the rows stand for; null while there is none, or something is wrong with a row. */
export const pairsOf = (
  pairs: readonly PairDraft[],
  source: Attribute,
  target: Attribute
): Pair[] | null => {
  const { unfinished, repeated } = pairProblems(pairs, source, target);
  const found = unfinishedPairsOf(pairs, source, target);
  return found.length === 0 || unfinished > 0 || repeated.size > 0 ? null : (found as Pair[]);
};

export const withEmptyPair = (pairs: readonly PairDraft[]): PairDraft[] => [
  ...pairs,
  { key: nextKey(pairs), from: null, to: null }
];

/** The rows with pairs added. A value that is there already gets what is written for it now. */
export const withPairs = (
  pairs: readonly PairDraft[],
  added: readonly Pair[],
  source: Attribute,
  target: Attribute
): PairDraft[] => {
  const left = pairSourceOf(source);
  const rows = pairs.filter(pair => unfinishedPairsOf([pair], source, target).length > 0);
  const places = new Map(rows.map((row, index) => [pairKey(valueOfDraft(left, row.from)), index]));
  let key = nextKey(rows);
  for (const { from, to } of added) {
    const draft = draftFromValue(target, to);
    const place = places.get(pairKey(from));
    if (place === undefined) {
      places.set(pairKey(from), rows.length);
      rows.push({ key: key++, from: draftFromValue(left, from), to: draft });
    } else rows[place] = { ...rows[place]!, to: draft };
  }
  return rows;
};

/** The rows with values to fill in first, where they are seen; those there already stay. */
export const withUnpaired = (
  pairs: readonly PairDraft[],
  values: readonly unknown[],
  source: Attribute,
  room: number
): PairDraft[] => {
  const left = pairSourceOf(source);
  const there = new Set(pairs.map(({ from }) => pairKey(valueOfDraft(left, from))));
  const key = nextKey(pairs);
  return [
    ...values
      .filter(value => !there.has(pairKey(value)))
      .slice(0, Math.max(0, room - pairs.length))
      .map((value, index) => ({
        key: key + index,
        from: draftFromValue(left, value),
        to: null
      })),
    ...pairs
  ];
};
