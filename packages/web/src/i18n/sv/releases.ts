import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const releases: Translation<typeof en.releases> = {
  countedPerTarget:
    'Hur många produkter som matchar visas vid varje mål nedan, med målets egen kanal och eget språk.',
  partOf_one: 'En av {{count, num}} kanaler och språk',
  partOf_other: 'En av {{count, num}} kanaler och språk',
  retry: 'Skicka igen till mål som misslyckades',
  copy: 'Skapa en ny utgåva från den här',
  copyTitle: 'Ny utgåva från {{release}}',
  copyText:
    'Tar med samma produkter eller kriterier. Produkterna kontrolleras igen, och inget skickas förrän du bekräftar.',
  products_one: '{{count, num}} produkt',
  products_other: '{{count, num}} produkter'
};
