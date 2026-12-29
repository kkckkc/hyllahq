import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const catalogs: Translation<typeof en.catalogs> = {
  newCatalog: 'Ny katalog',
  aCatalogGroupsAnAssortment:
    'En katalog samlar ett sortiment och dess kanaler inom arbetsytan, till exempel produkterna som säljs i ett land.',
  aCatalogThatAChannel: 'En katalog som en kanal fortfarande tillhör kan inte raderas.',
  howProductsGetIn: 'Hur produkter hamnar i den',
  byHand: 'För hand',
  byHandText: 'Du lägger till produkterna, en i taget eller med en massredigering.',
  byConditions: 'Med villkor',
  byConditionsText:
    'Produkter som matchar kommer med av sig själva, och lämnar när de inte gör det.',
  byHandHolds: 'Katalogen innehåller bara de poster du lägger till.',
  keepsRecords:
    'Katalogen behåller sina poster. Produkter som aldrig togs med kan läggas till för hand igen.',
  conditionsFor: 'Villkor för {{type}}',
  addType: 'Lägg till en posttyp',
  removeType: 'Ta bort villkoren för {{type}}',
  otherTypes: 'Poster av andra typer läggs till för hand. Varianter följer sin produkt.',
  exceptionsHint: 'Produkter som alltid eller aldrig är med i katalogen, vad villkoren än säger.',
  exceptionsFull: 'Högst {{max}} kan ändras åt gången. Spara, eller ställ in fler på deras poster.',
  joinOnSave_one: '{{count}} kommer med när du sparar',
  joinOnSave_other: '{{count}} kommer med när du sparar',
  leaveOnSave_one: '{{count}} lämnar när du sparar',
  leaveOnSave_other: '{{count}} lämnar när du sparar',
  filledBy: 'Fylls med',
  filledByConditions: 'Villkor',
  variantCount_one: '{{count, num}} variant',
  variantCount_other: '{{count, num}} varianter',
  recordCount_one: '{{count, num}} post',
  recordCount_other: '{{count, num}} poster',
  openInList: 'Öppna i postlistan',
  openTypeInList: 'Öppna {{type}} i postlistan',
  valuesIn: 'Värden som skiljer sig i {{catalog}}',
  valuesHint: 'Hur många poster som har ett eget värde för katalogen. Det anges på posten.',
  noValuesCanDiffer:
    'Inget attribut kan ha ett värde för en katalog. Tillåt det på attributet, under Attribut.',
  readyFor: 'Redo för {{catalog}}',
  readyHint: 'Poster med alla värden som en kanal kräver, på vart och ett av dess språk.',
  readyNoChannels: 'Katalogen har inga kanaler än. Vad de kräver avgör vad som är komplett.',
  readyNothingRequired: 'Katalogens kanaler kräver inget av dess poster.',
  completeOf: '{{share}} · {{complete}} av {{records}} kompletta',
  incompleteOfType_one: '{{type}}: {{count, num}} ofullständig',
  incompleteOfType_other: '{{type}}: {{count, num}} ofullständiga',
  conditionsBroken:
    'Vissa villkor i katalogen kan inte användas, så dess produkter blir kvar som de är:'
};
