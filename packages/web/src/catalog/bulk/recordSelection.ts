import type { BulkSelectionInput } from '@hyllahq/api-types/bulkActionsContract';
import type { EntitySearchFilterInput } from '@hyllahq/api-types/entitiesContract';
import { useState } from 'react';

export type Selected = {
  ids: ReadonlySet<string>;
  /** Everything the filters match, whatever `ids` holds */
  all: boolean;
};

const nothing: Selected = { ids: new Set(), all: false };

/** What a bulk action is run on: the ticked records, or everything the filters match. */
export const selectionOf = (
  entityTypeId: string,
  { ids, all }: Selected,
  filter: EntitySearchFilterInput
): BulkSelectionInput =>
  all || ids.size === 0
    ? { entity_type_id: entityTypeId, filter }
    : { entity_type_id: entityTypeId, ids: [...ids] };

/** The records ticked in a list. It is emptied when `key`, what the list shows, changes. */
export const useRecordSelection = (key: string) => {
  const [state, setState] = useState<Selected & { key: string }>({ ...nothing, key });
  const current = state.key === key ? state : { ...nothing, key };
  return {
    ids: current.ids,
    all: current.all,
    has: (id: string) => current.all || current.ids.has(id),
    set: (ids: readonly string[], selected: boolean) => {
      const next = new Set(current.ids);
      for (const id of ids) {
        if (selected) next.add(id);
        else next.delete(id);
      }
      setState({ key, ids: next, all: false });
    },
    only: (ids: readonly string[]) => setState({ key, ids: new Set(ids), all: false }),
    selectAll: () => setState({ key, ids: current.ids, all: true }),
    clear: () => setState({ ...nothing, key })
  };
};
