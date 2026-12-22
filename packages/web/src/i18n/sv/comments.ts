import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const comments: Translation<typeof en.comments> = {
  title: 'Kommentarer',
  allThreads: 'Alla trådar på posten',
  theRecord: 'Posten',
  none: 'Inga kommentarer än.',
  showAllThreads: 'Visa alla trådar',
  comment: 'Kommentera',
  reply: 'Svara',
  newThread: 'Ny kommentar på {{place}}',
  placeholder: 'Skriv en kommentar, eller @nämn någon',
  people: 'Personer att nämna',
  resolve: 'Markera som löst',
  reopen: 'Öppna igen',
  resolvedBy: 'Löst av {{name}}',
  resolvedThreads_one: '{{count, num}} löst tråd',
  resolvedThreads_other: '{{count, num}} lösta trådar',
  someone: 'Någon',
  count_one: '{{count, num}} kommentarstråd',
  count_other: '{{count, num}} kommentarstrådar'
};
