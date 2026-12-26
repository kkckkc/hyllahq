import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import { useEffect, useRef, useState } from 'react';
import { draftOfFilter, type FilterDraft, filterOfDraft, isSameWritten } from './filterDraft';

const TYPING_DELAY_MS = 300;

/**
 * The filter of the list while its conditions are edited. What is finished is applied, after a pause
 * while typing. A filter that changes elsewhere, as when a view is opened, replaces what is edited.
 */
export const useFilterDraft = (
  filter: RecordFilter,
  {
    of,
    active,
    attributes,
    onApply
  }: {
    /** What is listed; for something else, what was unfinished is forgotten */
    of: string;
    /** Whether the conditions are what the list is narrowed by; nothing is applied otherwise */
    active: boolean;
    attributes: readonly Attribute[];
    onApply: (filter: RecordFilter) => void;
  }
) => {
  const [state, setState] = useState(() => ({
    draft: draftOfFilter(filter),
    typing: false,
    of,
    filter,
    /** What was applied and has not come back as the filter yet */
    applied: [] as RecordFilter[]
  }));
  if (state.of !== of) {
    setState({ draft: draftOfFilter(filter), typing: false, of, filter, applied: [] });
  } else if (!isSameWritten(state.filter, filter)) {
    const index = state.applied.findIndex(one => isSameWritten(one, filter));
    const own = index >= 0 || isSameWritten(filterOfDraft(state.draft, attributes), filter);
    setState({
      draft: own ? state.draft : draftOfFilter(filter),
      typing: own && state.typing,
      of,
      filter,
      applied: own ? state.applied.slice(index + 1) : []
    });
  }

  const next = filterOfDraft(state.draft, attributes);
  const latest = useRef({ next, onApply });
  latest.current = { next, onApply };
  const waiting = active && !isSameWritten(next, filter);
  const nextKey = JSON.stringify(next);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each change starts the pause over
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(
      () => {
        const { next, onApply } = latest.current;
        setState(current => ({ ...current, applied: [...current.applied, next] }));
        onApply(next);
      },
      state.typing ? TYPING_DELAY_MS : 0
    );
    return () => clearTimeout(timer);
  }, [waiting, nextKey, state.typing]);

  return {
    draft: state.draft,
    change: (change: Partial<FilterDraft>, typing = false) =>
      setState(current => ({ ...current, draft: { ...current.draft, ...change }, typing }))
  };
};
