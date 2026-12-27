import type { RuleTotals } from '@hyllahq/api-types/rulesContract';
import { useEffect, useRef, useState } from 'react';
import { countAll } from './ruleTotals';

export type TotalsState = {
  status: 'idle' | 'running' | 'done' | 'cancelled' | 'failed';
  sum: RuleTotals | null;
  error: unknown;
};

/** Counts what a rule would do, answer by answer. Stops when it is cancelled or no longer shown. */
export const useRuleTotals = (
  ask: (after: string | undefined, signal: AbortSignal) => Promise<RuleTotals>
) => {
  const [state, setState] = useState<TotalsState>({ status: 'idle', sum: null, error: null });
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const start = async () => {
    running.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    running.current = controller;
    setState({ status: 'running', sum: null, error: null });
    try {
      await countAll(
        after => ask(after, signal),
        signal,
        sum => setState({ status: 'running', sum, error: null })
      );
      if (!signal.aborted) setState(current => ({ ...current, status: 'done' }));
    } catch (error) {
      // A cancelled request fails too
      if (!signal.aborted) setState(current => ({ ...current, status: 'failed', error }));
    }
  };

  const cancel = () => {
    running.current?.abort();
    setState(current =>
      current.status === 'running' ? { ...current, status: 'cancelled' } : current
    );
  };

  return { ...state, start, cancel };
};
