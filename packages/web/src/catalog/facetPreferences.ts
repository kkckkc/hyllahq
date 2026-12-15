import { useState } from 'react';

const read = <T>(key: string, parse: (stored: unknown) => T): T => {
  try {
    return parse(JSON.parse(localStorage.getItem(key) ?? 'null'));
  } catch {
    return parse(null);
  }
};

const write = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage is full or off limits: the choice still holds for now, it is just not remembered
  }
};

const useStored = <T>(key: string, parse: (stored: unknown) => T) => {
  const [value, setValue] = useState(() => read(key, parse));
  return [
    value,
    (next: T) => {
      setValue(next);
      write(key, next);
    }
  ] as const;
};

/** The ids in what was stored; none when it is something else. */
export const parseIds = (stored: unknown): string[] =>
  Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];

const parseOpen = (stored: unknown) => stored !== false;

/** Whether the facet panel is shown, remembered per browser. It starts shown. */
export const useFacetsOpen = () => useStored('hyllahq.catalog.facets', parseOpen);

/** The attributes the user added as facets of one record type, remembered per browser. */
export const useAddedFacets = (workspace: string, entityTypeId: string) => {
  const [ids, setIds] = useStored(`hyllahq.catalog.facets.${workspace}.${entityTypeId}`, parseIds);
  return {
    ids,
    add: (id: string) => ids.includes(id) || setIds([...ids, id]),
    remove: (id: string) => setIds(ids.filter(other => other !== id))
  };
};
