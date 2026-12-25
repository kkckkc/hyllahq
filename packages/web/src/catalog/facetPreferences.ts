import { readStored, useStored } from '../lib/stored';
import type { BuiltInFacetId } from './facetFilters';

/** Whether the filters are docked was once remembered for all record types together. */
export const SHARED_DOCKED_KEY = 'hyllahq.catalog.facets';

/** The key says open, from when the filters were only ever a sidebar: choices made then still hold. */
export const facetsDockedKey = (workspace: string, entityTypeId: string) =>
  `hyllahq.catalog.facetsOpen.${workspace}.${entityTypeId}`;

export const addedFacetsKey = (workspace: string, entityTypeId: string) =>
  `hyllahq.catalog.facets.${workspace}.${entityTypeId}`;

export const hiddenFacetsKey = (workspace: string, entityTypeId: string) =>
  `hyllahq.catalog.hiddenFacets.${workspace}.${entityTypeId}`;

/** The ids stored under a key; none when it holds something else. */
export const readIds = (key: string): string[] => {
  const stored = readStored(key);
  return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
};

/**
 * Whether the filters are docked as a sidebar: as chosen for the record type, else as once chosen for
 * all of them, else not.
 */
export const readFacetsDocked = (key: string): boolean => {
  const stored = readStored(key);
  return typeof stored === 'boolean' ? stored : readStored(SHARED_DOCKED_KEY) === true;
};

const withId = (ids: readonly string[], id: string, on: boolean) => {
  const others = ids.filter(other => other !== id);
  return on ? [...others, id] : others;
};

/**
 * The facets the user chose to see for one record type, remembered per browser: the attributes that
 * were added, and the built-in facets that were hidden, so that new built-in ones start shown.
 */
export const useFacetPreferences = (workspace: string, entityTypeId: string) => {
  const [added, setAdded] = useStored(addedFacetsKey(workspace, entityTypeId), readIds);
  const [hidden, setHidden] = useStored(hiddenFacetsKey(workspace, entityTypeId), readIds);
  return {
    added,
    hidden,
    showAttribute: (id: string, shown: boolean) => setAdded(withId(added, id, shown)),
    showBuiltIn: (id: BuiltInFacetId, shown: boolean) => setHidden(withId(hidden, id, !shown)),
    reset: () => {
      setAdded([]);
      setHidden([]);
    }
  };
};
