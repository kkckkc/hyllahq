import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const types: Translation<typeof en.types> = {
  text: { label: 'Text', hint: 'En rad' },
  rich_text: { label: 'Formaterad text', hint: 'Stycken, listor' },
  number: { label: 'Tal', hint: 'Vanligt tal' },
  measurement: { label: 'Mått', hint: 'Tal med enhet' },
  price: { label: 'Pris', hint: 'Belopp och valuta' },
  boolean: { label: 'Ja/nej', hint: 'Ja / nej' },
  date: { label: 'Datum', hint: 'Kalenderdatum' },
  select: { label: 'Val', hint: 'Ett ur en lista av alternativ' },
  multi_select: { label: 'Flerval', hint: 'Flera alternativ' },
  table: { label: 'Tabell', hint: 'Rader med kolumner' },
  entity_reference: { label: 'Entitetsreferens', hint: 'Pekar på poster' },
  asset_reference: { label: 'Resursreferens', hint: 'Bild, video eller fil' },
  carbon_footprint: { label: 'Koldioxidavtryck', hint: 'CO2e och metod' }
};
