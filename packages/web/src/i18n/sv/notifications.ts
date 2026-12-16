import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const notifications: Translation<typeof en.notifications> = {
  nothingNew: 'Inget nytt',
  unread: '{{unread}} olästa',
  markAllAsRead: 'Markera alla som lästa',
  noNotifications: 'Inga aviseringar.',
  notifications: 'Aviseringar',
  showInTheAssetLibrary: 'Visa i resursbiblioteket',
  showInChanges: 'Visa i Ändringar',
  showTheChanges: 'Visa ändringarna',
  openView: 'Öppna vyn',
  thisViewIsNoLonger: 'Vyn är inte längre tillgänglig.',
  markAsRead: 'Markera som läst',
  select: 'Välj en avisering för att läsa den.',
  filter: 'Visa',
  filterAll: 'Alla',
  filterComments: 'Kommentarer',
  filterChanges: 'Ändringar',
  filterSystem: 'System',
  details: 'Detaljer',
  today: 'I dag',
  yesterday: 'I går',
  nothingHere: 'Inget av det här slaget.',
  openInEditor: 'Öppna i redigeraren',
  currentValue: 'Nuvarande värde',
  noValue: 'Inget värde'
};
