import type { RuleTotals } from '@hyllahq/api-types/rulesContract';
import { describe, expect, it } from 'vitest';
import { addTotals, countAll } from './ruleTotals';

const page = (next: string | null, extra: Partial<RuleTotals> = {}): RuleTotals => ({
  problem: null,
  action_problems: [],
  restricted: false,
  total: 4,
  done: 2,
  next,
  matched: 1,
  set: 3,
  removed: 1,
  errors: 0,
  failing: 2,
  failing_live: 1,
  skipped: [],
  unpaired: [],
  unpaired_truncated: false,
  ...extra
});

describe('totals of a rule', () => {
  it('adds up values without a pair however they are written', () => {
    const unpaired = (value: string, count: number) => ({ attribute_id: 'a', value, count });
    const sum = addTotals(
      page('a', { unpaired: [unpaired('Silk', 1), unpaired('Wool', 2)], unpaired_truncated: true }),
      page(null, { unpaired: [unpaired('silk ', 4)] })
    );
    expect(sum.unpaired).toEqual([unpaired('Silk', 5), unpaired('Wool', 2)]);
    expect(sum.unpaired_truncated).toBe(true);
  });

  it('adds up skipped values by reason and source', () => {
    const sum = addTotals(
      page('a', {
        restricted: true,
        skipped: [
          { reason: 'has_value', source: 'ui', count: 2 },
          { reason: 'no_result', source: null, count: 1 }
        ]
      }),
      page(null, {
        skipped: [
          { reason: 'has_value', source: 'import:erp', count: 5 },
          { reason: 'has_value', source: 'ui', count: 1 }
        ]
      })
    );
    expect(sum).toMatchObject({ restricted: true, done: 4, matched: 2, set: 6, removed: 2 });
    expect(sum).toMatchObject({ failing: 4, failing_live: 2 });
    expect(sum.skipped).toEqual([
      { reason: 'has_value', source: 'import:erp', count: 5 },
      { reason: 'has_value', source: 'ui', count: 3 },
      { reason: 'no_result', source: null, count: 1 }
    ]);
  });

  it('goes on from each answer until there is no more', async () => {
    const asked: (string | undefined)[] = [];
    const done: number[] = [];
    await countAll(
      async after => {
        asked.push(after);
        return page(after === undefined ? 'a' : null);
      },
      new AbortController().signal,
      sum => done.push(sum.done)
    );
    expect(asked).toEqual([undefined, 'a']);
    expect(done).toEqual([2, 4]);
  });

  it('leaves out an answer that comes after it was cancelled, and asks no more', async () => {
    const controller = new AbortController();
    const done: number[] = [];
    let asked = 0;
    await countAll(
      async () => {
        if (++asked === 2) controller.abort();
        return page('more');
      },
      controller.signal,
      sum => done.push(sum.done)
    );
    expect(asked).toBe(2);
    expect(done).toEqual([2]);
  });
});
