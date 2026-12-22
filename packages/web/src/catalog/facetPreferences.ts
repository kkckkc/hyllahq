import { useState } from 'react';
import type { BuiltInFacetId } from './facetFilters';

/** What is stored under a key; null when nothing, or something broken, is. */
const readStored = (key: string): unknown => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
};

const write = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage is full or off limits: the choice still holds for now, it is just not remembered
  }
};

/** A remembered value. It follows its key: another key gives what is stored under that one. */
const useStored = <T>(key: string, read: (key: string) => T) => {
  const [held, setHeld] = useState(() => ({ key, value: read(key) }));
  const current = held.key === key ? held : { key, value: read(key) };
  if (current !== held) setHeld(current);
  return [
    current.value,
    (value: T) => {
      setHeld({ key, value });
      write(key, value);
    }
  ] as const;
};

/** Whether the panel is shown was once remembered for all record types together. */
export const SHARED_OPEN_KEY = 'hyllahq.catalog.facets';

export const facetsOpenKey = (workspace: string, entityTypeId: string) =>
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

/** Whether the panel is shown: as chosen for the record type, else as once chosen for all of them. */
export const readFacetsOpen = (key: string): boolean => {
  const stored = readStored(key);
  return typeof stored === 'boolean' ? stored : readStored(SHARED_OPEN_KEY) !== false;
};

/** Whether the facet panel is shown, remembered per browser and record type. It starts shown. */
export const useFacetsOpen = (workspace: string, entityTypeId: string) =>
  useStored(facetsOpenKey(workspace, entityTypeId), readFacetsOpen);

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
