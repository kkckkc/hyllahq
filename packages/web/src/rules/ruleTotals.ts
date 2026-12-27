import { pairKey } from '@hyllahq/api-types/ruleMap';
import type { RuleTotals } from '@hyllahq/api-types/rulesContract';

const skipKey = ({ reason, source }: RuleTotals['skipped'][number]) => `${reason}|${source}`;

const unpairedKey = ({ attribute_id, value }: RuleTotals['unpaired'][number]) =>
  `${attribute_id}|${pairKey(value)}`;

/** The counts of the answers so far with those of the next. */
export const addTotals = (sum: RuleTotals | null, page: RuleTotals): RuleTotals => {
  if (sum === null) return page;
  const skipped = new Map(sum.skipped.map(entry => [skipKey(entry), entry]));
  for (const entry of page.skipped) {
    const key = skipKey(entry);
    skipped.set(key, { ...entry, count: entry.count + (skipped.get(key)?.count ?? 0) });
  }
  const unpaired = new Map(sum.unpaired.map(entry => [unpairedKey(entry), entry]));
  for (const entry of page.unpaired) {
    const known = unpaired.get(unpairedKey(entry)) ?? { ...entry, count: 0 };
    unpaired.set(unpairedKey(entry), { ...known, count: known.count + entry.count });
  }
  return {
    ...page,
    restricted: sum.restricted || page.restricted,
    done: sum.done + page.done,
    matched: sum.matched + page.matched,
    set: sum.set + page.set,
    removed: sum.removed + page.removed,
    errors: sum.errors + page.errors,
    unpaired: [...unpaired.values()].toSorted((a, b) => b.count - a.count),
    unpaired_truncated: sum.unpaired_truncated || page.unpaired_truncated,
    failing: sum.failing + page.failing,
    failing_live: sum.failing_live + page.failing_live,
    skipped: [...skipped.values()].toSorted((a, b) => b.count - a.count)
  };
};

/** Asks until every record is counted or the signal says to stop, and tells the counts so far. */
export const countAll = async (
  ask: (after: string | undefined) => Promise<RuleTotals>,
  signal: AbortSignal,
  onCount: (sum: RuleTotals) => void
) => {
  let sum: RuleTotals | null = null;
  let after: string | undefined;
  do {
    const page = await ask(after);
    if (signal.aborted) return;
    sum = addTotals(sum, page);
    onCount(sum);
    after = page.next ?? undefined;
  } while (after !== undefined);
};
