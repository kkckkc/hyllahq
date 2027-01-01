import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const releases: Translation<typeof en.releases> = {
  live: 'Publicerad',
  next: 'Nästa',
  channelPaused: 'Väntar eftersom kanalen är pausad. Den skickas när kanalen återupptas.',
  countedPerTarget:
    'Hur många produkter som matchar visas vid varje mål nedan, med målets egen kanal och eget språk.',
  retry: 'Skicka igen till mål som misslyckades',
  copy: 'Skapa en ny utgåva från den här',
  copyTitle: 'Ny utgåva från {{release}}',
  copyText:
    'Tar med samma produkter eller kriterier. Produkterna kontrolleras igen, och inget skickas förrän du bekräftar.',
  createdAt: 'Skapad {{date}}',
  keywords: 'utgåva release publicera lansera schemalägga godkänna kanal',
  subtitle:
    'Frysta uppsättningar av produkter som skickas till mål i en eller flera kanaler vid en vald tid.',
  new: 'Ny utgåva',
  allChannels: 'Alla kanaler',
  time: 'Tid',
  blocked: 'Blockerade produkter',
  changed: 'Ändrade produkter',
  blockers: 'Hinder',
  noBlockers: 'Inget hålls tillbaka.',
  refusals: 'Avvisat av mottagaren',
  refusalsText:
    'Det som inte kunde skickas för att en tillgångs fil misslyckades, och det som Amazon eller Google avvisade när utgåvan skickades, eller hittade fel på senare. De tillfrågas var 15:e minut.',
  parentRecord: 'Överordnad produkt',
  problem_missing_sources:
    'Inget kan skickas till målet: dess format kräver attribut som saknar källa. Ge dem en i filens upplägg på målets sida och kontrollera releasen igen. Saknas: {{attributes}}',
  problem_schema_unavailable:
    'Amazon kunde inte tillfrågas om vad produkttyperna tar emot. Kontrollera målets inloggningsuppgifter och kontrollera utgåvan igen.',
  otherIssues_one: '{{count, num}} varning eller utelämnad produkt',
  otherIssues_other: '{{count, num}} varningar och utelämnade produkter',
  outsideIssues_one: '{{count, num}} gång ingår en produkt inte i en kanals sortiment',
  outsideIssues_other: '{{count, num}} gånger ingår en produkt inte i en kanals sortiment',
  outsideText:
    'Kanalens katalog eller villkor utelämnar dem, så det finns inget att åtgärda. Utgåvans övriga kanaler får dem ändå.',
  release: 'Utgåva',
  steps: 'Det som är kvar efter varje steg',
  stepSelected: '{{count, num}} valda',
  stepAssortment: '{{count, num}} i sortimentet',
  stepPassed: '{{count, num}} klarade kontrollerna',
  stepBlocked: '{{count, num}} blockerade',
  stepExcluded: '{{count, num}} utelämnade',
  exclude: 'Utelämna',
  excludeNamed: 'Utelämna {{product}}',
  include: 'Ta med igen',
  includeNamed: 'Ta med {{product}} igen',
  openRecord: 'Öppna posten',
  changesText:
    'Jämfört med vad varje mål hade när utgåvan senast kontrollerades eller frystes. Pris och lager med egna uppdateringar räknas inte med.',
  changesNotRecorded:
    'Vad målen hade tidigare sparades inte för den här utgåvan. Där den är fryst kan varje kanal jämföras med utgåvan före.',
  noChanges: 'Målen har redan allt som det skulle skickas.',
  onlyForm: 'Bara formen den skickas i skiljer sig',
  plan: 'Leveransplan',
  unchecked: 'Du har gjort ändringar. Kontrollera utgåvan igen för att de ska gälla.',
  noneInChannel: 'Ingen utgåva har omfattat kanalen än.',
  showAll: 'Visa alla utgåvor',
  newText:
    'Produkterna kontrolleras när utgåvan har skapats, och inget skickas förrän du bekräftar.',
  preview: 'Förhandsvisning',
  previewWaits: 'Välj minst ett leveransmål för att se vad utgåvan skulle innehålla.',
  previewText:
    'Utgår från den senast kända beredskapen. Målens regler kontrolleras när utgåvan skapas.',
  willSend: 'Produkter att skicka',
  willRemove: 'Produkter att ta bort',
  places: 'Kanaler',
  placeMatched_one: '{{count, num}} produkt',
  placeMatched_other: '{{count, num}} produkter',
  placeBlocked: '{{count, num}} inte redo',
  placeOutside: '{{count, num}} ingår inte i sortimentet',
  signOff: 'Måste godkännas av: {{role}}',
  noSignOff: 'Behöver inget godkännande',
  rollback: 'Återställning',
  rollbackTitle: 'Återställ {{release}}',
  rollbackSource: 'Öppna {{release}}, som den ångrar',
  rollbackKeeps: 'pris och lager lämnas som de är',
  rollbackLeftOut: 'Utelämnas: {{reason}}',
  rollbackBlocked: 'Det som inte kan återställas lämnas som det är. Resten går tillbaka.',
  excludedProducts: 'Utelämnade produkter',
  incomplete: 'Ange ett namn, välj minst ett mål och gör klart kriterierna.'
};
