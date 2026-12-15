import { useSyncExternalStore } from 'react';

export const COLLAPSED_KEY = 'hyllahq.sidebar.collapsed';

const listeners = new Set<() => void>();

/** Whether the sidebar is collapsed; expanded when nothing, or something broken, is stored. */
export const readCollapsed = (): boolean => {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
};

let collapsed = readCollapsed();

export const setSidebarCollapsed = (value: boolean) => {
  collapsed = value;
  try {
    localStorage.setItem(COLLAPSED_KEY, String(value));
  } catch {
    // Storage is full or off limits: the sidebar still collapses, it is just not remembered
  }
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Below this width the sidebar stacks above the content and is never a rail */
const NARROW = '(width < 48rem)';

const subscribeNarrow = (listener: () => void) => {
  const query = window.matchMedia(NARROW);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
};

/** Whether the sidebar is an icon rail, remembered per browser. Shared by the shell and sidebar. */
export const useSidebarCollapsed = () => {
  const preferred = useSyncExternalStore(subscribe, () => collapsed);
  const narrow = useSyncExternalStore(subscribeNarrow, () => window.matchMedia(NARROW).matches);
  return { collapsed: preferred && !narrow, setCollapsed: setSidebarCollapsed };
};
