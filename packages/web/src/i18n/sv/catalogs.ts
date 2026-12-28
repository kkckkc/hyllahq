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
  conditionsBroken:
    'Vissa villkor i katalogen kan inte användas, så dess produkter blir kvar som de är:'
};
