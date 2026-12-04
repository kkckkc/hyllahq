export type Theme = 'light' | 'dark';
export type ThemePreference = Theme | 'system';

const storageKey = 'theme';
const darkQuery = '(prefers-color-scheme: dark)';
const listeners = new Set<() => void>();

export const parsePreference = (value: unknown): ThemePreference =>
  value === 'light' || value === 'dark' ? value : 'system';

export const resolveTheme = (preference: ThemePreference, prefersDark: boolean): Theme => {
  if (preference !== 'system') return preference;
  return prefersDark ? 'dark' : 'light';
};

// Storage throws when the browser blocks it; the preference then lasts until reload
const readStored = (): ThemePreference => {
  try {
    return parsePreference(localStorage.getItem(storageKey));
  } catch {
    return 'system';
  }
};

let current: ThemePreference = 'system';

const apply = () => {
  document.documentElement.dataset['theme'] = resolveTheme(current, matchMedia(darkQuery).matches);
};

export const getThemePreference = () => current;

export const setThemePreference = (preference: ThemePreference) => {
  current = preference;
  try {
    localStorage.setItem(storageKey, preference);
  } catch {
    // See readStored
  }
  apply();
  for (const listener of listeners) listener();
};

export const subscribeThemePreference = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Call once, before the first render. */
export const initTheme = () => {
  current = readStored();
  apply();
  matchMedia(darkQuery).addEventListener('change', apply);
};
