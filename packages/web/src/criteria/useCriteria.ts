import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { attributesQuery } from '../attributes/attributeQueries';
import {
  draftOfFilter,
  type FilterDraft,
  filterOfDraft,
  finishedRows
} from '../catalog/filterDraft';
import { type OwnScope, withEmptyRow, withOwnScope } from './conditionRows';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const COUNT_DELAY_MS = 300;

export const NO_CRITERIA: RecordFilter = { match: 'all', conditions: [] };

/** Without known criteria it starts unfinished, so that they do not become every record unseen. */
export const initialDraft = (filter: RecordFilter | null): FilterDraft =>
  filter === null
    ? { ...draftOfFilter(NO_CRITERIA), rows: withEmptyRow([]) }
    : draftOfFilter(filter);

/**
 * Criteria that can be edited in place. Until they are, they are those given, such as of a saved
 * view that is followed; what is edited is a copy, which undoing the changes throws away.
 */
export const useCriteria = ({
  of,
  filter: known,
  own,
  editing = false
}: {
  /** What the criteria are from; for something else, what was edited is forgotten */
  of: string;
  /** Null when they cannot be told, such as of a view that is gone */
  filter: RecordFilter | null;
  /** Where completeness and readiness are always read, if that cannot be chosen */
  own?: OwnScope | undefined;
  /** Whether they are edited from the start */
  editing?: boolean;
}) => {
  const attributes = useQuery(attributesQuery(useWorkspaceId())).data ?? [];
  const [changed, setChanged] = useState<{ of: string; draft: FilterDraft } | null>(null);
  const given = known ?? NO_CRITERIA;
  const givenKey = JSON.stringify(known);
  const initial = useMemo(
    () => initialDraft(JSON.parse(givenKey) as RecordFilter | null),
    [givenKey]
  );
  const edited = changed?.of === of ? changed.draft : editing ? initial : null;
  const draft = edited && {
    ...edited,
    rows: edited.rows.map(row => withOwnScope(row, own))
  };
  const filter = draft === null ? given : filterOfDraft(draft, attributes);

  const key = JSON.stringify(filter);
  const [settled, setSettled] = useState(key);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(key), COUNT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [key]);

  return {
    /** The conditions while they are edited; null while they are those given */
    draft,
    filter,
    /** Whether the criteria can be told, or are edited */
    known: known !== null || draft !== null,
    /** The filter to count matches of, which follows after a pause while typing */
    counted: draft === null ? given : (JSON.parse(settled) as RecordFilter),
    /** Whether a condition asks nothing yet, so that leaving it out would let more records in */
    unfinished: draft !== null && finishedRows(draft, attributes).length < draft.rows.length,
    edit: () => setChanged({ of, draft: initial }),
    change: (change: Partial<FilterDraft>) =>
      setChanged(current => ({
        of,
        draft: { ...(current?.of === of ? current.draft : initial), ...change }
      })),
    /** Null when there is nothing to go back to */
    undo: editing ? null : () => setChanged(null)
  };
};

export type EditedCriteria = ReturnType<typeof useCriteria>;
