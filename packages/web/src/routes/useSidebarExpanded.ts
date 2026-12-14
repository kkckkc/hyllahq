import { useState } from 'react';

const EXPANDED_GROUPS = 'hyllahq.sidebar.expanded';

/** The ids stored under a key; none when nothing, or something broken, is stored. */
const read = (key: string): Set<string> => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return new Set(Array.isArray(stored) ? stored.filter(id => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
};

const write = (key: string, ids: Set<string>) => {
  try {
    localStorage.setItem(key, JSON.stringify([...ids]));
  } catch {
    // Storage is full or off limits: the sidebar still toggles, it is just not remembered
  }
};

const useStoredSet = (key: string) => {
  const [ids, setIds] = useState(() => read(key));
  const toggle = (id: string) => {
    const next = new Set(ids);
    if (!next.delete(id)) next.add(id);
    setIds(next);
    write(key, next);
  };
  return { has: (id: string) => ids.has(id), toggle };
};

/** Which merged entries are folded out, remembered per browser. They start folded in. */
export const useSidebarExpanded = () => useStoredSet(EXPANDED_GROUPS);
