import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const components: Translation<typeof en.components> = {
  commandPalette: 'Kommandopalett',
  search: 'Sök',
  results: 'Resultat',
  moveHint: 'flytta',
  openHint: 'öppna',
  actionsHint: 'bara åtgärder',
  open: 'Öppna',
  remove: 'Ta bort {{item}}',
  noResults: 'Inga träffar',
  optional: '(valfritt)',
  theme: 'Tema',
  lightTheme: 'Ljust',
  darkTheme: 'Mörkt',
  systemTheme: 'Systemets'
};
