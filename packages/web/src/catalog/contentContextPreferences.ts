import { useSyncExternalStore } from 'react';

/** The channel and locale the user last picked; each left out when none (any) was picked. */
export type ContentContext = { channel?: string; locale?: string };

const KEY = 'hyllahq.catalog.context';

const listeners = new Set<() => void>();

const parse = (stored: unknown): ContentContext => {
  const record = typeof stored === 'object' && stored !== null ? (stored as ContentContext) : {};
  return {
    ...(typeof record.channel === 'string' && record.channel !== ''
      ? { channel: record.channel }
      : {}),
    ...(typeof record.locale === 'string' && record.locale !== '' ? { locale: record.locale } : {})
  };
};

const load = (): ContentContext => {
  try {
    return parse(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return {};
  }
};

let current = load();

/** What was picked last, for code that is not a component. */
export const readContentContext = () => current;

/** Remembers the pick for every screen that shows a channel and a locale; per browser. */
export const setContentContext = (next: ContentContext) => {
  const merged = parse({ ...current, ...next });
  if (merged.channel === current.channel && merged.locale === current.locale) return;
  current = merged;
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Storage is full or off limits: the pick still holds for now, it is just not remembered
  }
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The channel and locale picked last, shared by the record list and the record screen. */
export const useContentContext = () => useSyncExternalStore(subscribe, readContentContext);
