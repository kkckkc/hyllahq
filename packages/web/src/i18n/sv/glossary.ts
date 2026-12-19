import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const glossary: Translation<typeof en.glossary> = {
  title: 'Ordlista',
  subtitle:
    'Rekommenderade termer och termer som inte ska översättas. Översättare ser dem, och översättningstjänster och AI-översättning får dem.',
  addTerm: 'Lägg till term',
  editTerm: 'Redigera term',
  dialogHelp: 'Termen skrivs på källspråket för det språk den gäller.',
  language: 'Språk',
  allLanguages: 'Alla språk',
  everyLanguage: 'Varje språk',
  term: 'Term',
  translation: 'Översättning',
  keepAsIs: 'Översätt inte',
  notTranslated: 'översätts inte',
  noTerms: 'Inga termer ännu.',
  actionsFor: 'Åtgärder för {{term}}',
  deleteHelp:
    'Termen visas inte längre för översättare och skickas inte till översättningstjänster.',
  importCsv: 'Importera CSV',
  exportCsv: 'Exportera CSV',
  imported: '{{created, num}} tillagda, {{updated, num}} ändrade',
  nothingImported: 'Inget importerades. Rätta de här raderna och försök igen:',
  rowError: 'Rad {{row, num}}: {{message}}',
  csvHelp:
    'En CSV-fil har kolumnerna locale, term och translation. Tom översättning betyder att termen inte översätts.',
  nounTerm: 'ordlisteterm'
};
