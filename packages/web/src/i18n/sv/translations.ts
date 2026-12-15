import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const translations: Translation<typeof en.translations> = {
  title: 'Översättningar',
  subtitle: 'Arbeta igenom det som saknas eller är inaktuellt, ett språk i taget.',
  targetLanguage: 'Målspråk',
  languageProgress: '{{locale}}: {{percent}} % översatt',
  show: 'Visa',
  todo: 'Att göra',
  missing: 'Saknas',
  outdated: 'Inaktuella',
  inReview: 'Under granskning',
  leftToDo: '{{count}} av {{total}} värden kvar att göra på {{locale}}',
  queue: 'Kö',
  loadMore: 'Visa fler',
  nothingLeft: 'Inget kvar att göra här.',
  noLanguages:
    'Det finns inget att översätta till ännu. Ett språk kan översättas när det är påslaget och faller tillbaka på ett annat, som är källan det översätts från.',
  translate: 'Översätt',
  allChannels: 'alla kanaler',
  sourceLabel: 'källa',
  changedSinceTranslation: 'ändrad sedan översättningen',
  noSource: 'Källan har inget värde.',
  translationLabel: 'översättning',
  characterCount: '{{count}} / {{max}}',
  tooLong: 'Högst {{max}} tecken',
  fallbackHint:
    'Tills en översättning sparas visar {{locale}} texten på {{source}} genom reservspråket.',
  saveAndNext: 'Spara och nästa',
  skip: 'Hoppa över',
  previous: 'Föregående',
  stillCorrect: 'Fortfarande rätt',
  keyboardHint: 'Mod+Enter sparar och går vidare, Alt+Ner hoppar över, Alt+Upp går tillbaka.',
  reviewHint: 'Översättningar till {{locale}} skickas för godkännande innan de tillämpas.',
  saved: 'Översättningen sparades',
  submitted: 'Översättningen skickades för granskning',
  markedCurrent: 'Översättningen behölls som den är',
  couldNotSave: 'Kunde inte spara översättningen',
  waitingForApproval: 'Den här översättningen väntar på godkännande.',
  openChanges: 'Öppna ändringar'
};
