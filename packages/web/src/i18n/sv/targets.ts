import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const targets: Translation<typeof en.targets> = {
  deliveryTarget: 'Leveransmål',
  moreActions: 'Mer för {{target}}',
  title: 'Leveranser',
  subtitle: 'Alla kanalers leveransmål: vad de får, när och hur det gick.',
  keywords: 'löpande leverans schema flöde mål skicka automatisk',
  none: 'Ingen kanal har något leveransmål än. Öppna en kanal för att lägga till ett.',
  target: 'Mål',
  add: 'Lägg till mål',
  newText: 'Vart kanalen levereras, och när. Inloggningsuppgifter visas aldrig igen.',
  copyTitle: 'Kopia av {{target}}',
  copyText:
    'Allt kopieras utom namnet och inloggningsuppgifterna. Välj vilket språk kopian gäller.',
  steps: 'Steg',
  destination: 'Destination',
  updates: 'Uppdateringar',
  file: 'Fil och regler',
  review: 'Granska',
  back: 'Tillbaka',
  continue: 'Fortsätt',
  create: 'Skapa mål',
  fileLater:
    'Filens layout, valideringen och prisuppdateringarna har standardvärden. Du kan ändra dem när målet är skapat.',
  fileCopied: 'Filens layout, valideringen och prisuppdateringarna är samma som för {{target}}.',
  noLanguage: 'Inget, bara värden utan språk',
  languagesHint: 'Ett mål tar än så länge ett språk. Kopiera det för att skicka ett till.',
  how: 'Så uppdateras det',
  automatic: 'Automatiskt',
  automaticText: 'Skickar produkterna som de är nu, enligt ett schema.',
  manual: 'För hand',
  manualText: 'Skickar produkterna som de är nu, när någon ber om det.',
  releases: 'Med utgåvor',
  fixed:
    'Du kan när som helst växla mellan automatiskt och för hand. Om målet tar emot utgåvor eller inte går inte att ändra senare: skapa ett nytt mål för det.',
  actsAsYou: 'Produkterna söks fram som du, med det du får se.',
  everything: 'Allt',
  everythingText: 'Allt som kanalen publicerar.',
  matching: 'Matchande produkter',
  matchingText: 'Bara de i kanalen som matchar kriterier vid tillfället.',
  ownCriteria: 'Egna kriterier',
  viewGone: 'En sparad vy som är borta',
  scoredHere:
    'Kompletthet och om en produkt är redo gäller kanalen på målets språk. Inget utanför kanalen skickas någonsin.',
  matches_one: '{{matched, num}} av kanalens {{count, num}} produkt matchar',
  matches_other: '{{matched, num}} av kanalens {{count, num}} produkter matchar',
  matchCount_one: '{{count, num}} produkt matchar',
  matchCount_other: '{{count, num}} produkter matchar',
  whenUnmatched: 'Produkter som inte längre matchar',
  remove: 'Ta bort dem',
  removeText: 'Tas bort från målet, precis som arkiverade produkter.',
  keep: 'Låt dem vara',
  keepText:
    'Ligger kvar på målet utan fler uppdateringar. Ett flöde som ersätts i sin helhet tappar dem.',
  gdsnWarning:
    'När en produkt tas bort från ett GDSN-mål får datapoolen veta att artikeln har utgått.',
  noTargets: 'Ingen kanal har något leveransmål än.',
  incomplete: 'Något saknas fortfarande ovan.',
  open: 'Öppna målet',
  deleteHelp:
    'Inget mer skickas till det, och dess historik tas bort. Det som redan har skickats finns kvar hos mottagaren.',
  auditNoun: 'löpande leverans',
  auditTitle: 'Löpande leveranser (tidigare)'
};
