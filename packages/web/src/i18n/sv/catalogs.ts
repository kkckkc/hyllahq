import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const catalogs: Translation<typeof en.catalogs> = {
  newCatalog: 'Ny katalog',
  aCatalogGroupsAnAssortment:
    'En katalog samlar ett sortiment och dess kanaler inom arbetsytan, till exempel produkterna som säljs i ett land.',
  aCatalogThatAChannel: 'En katalog som en kanal fortfarande tillhör kan inte raderas.'
};
