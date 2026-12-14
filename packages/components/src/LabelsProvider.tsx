import { createContext, type ReactNode, useContext } from 'react';

/** The texts built into the components, and how numbers are written. */
export type Labels = {
  commandPalette: string;
  search: string;
  results: string;
  /** Said in the footer of the command palette, after the key that does it. */
  moveHint: string;
  openHint: string;
  actionsHint: string;
  open: string;
  remove: (item: string) => string;
  noResults: string;
  dismiss: string;
  notifications: string;
  optional: string;
  theme: string;
  lightTheme: string;
  darkTheme: string;
  systemTheme: string;
  /** BCP 47 tag that number inputs are written in; the browser's own when undefined. */
  numberLocale: string | undefined;
};

const ENGLISH: Labels = {
  commandPalette: 'Command palette',
  search: 'Search',
  results: 'Results',
  moveHint: 'move',
  openHint: 'open',
  actionsHint: 'actions only',
  open: 'Open',
  remove: item => `Remove ${item}`,
  noResults: 'No results',
  dismiss: 'Dismiss',
  notifications: 'Notifications',
  optional: '(optional)',
  theme: 'Theme',
  lightTheme: 'Light',
  darkTheme: 'Dark',
  systemTheme: 'System',
  numberLocale: undefined
};

const LabelsContext = createContext<Labels>(ENGLISH);

/** Puts the components below it in another language. Without it they are in English. */
export const LabelsProvider = ({ labels, children }: { labels: Labels; children: ReactNode }) => (
  <LabelsContext value={labels}>{children}</LabelsContext>
);

export const useLabels = () => useContext(LabelsContext);
