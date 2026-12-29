import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';

type Codes = Pick<Catalog, 'locale_codes' | 'currency_codes'>;
type Follower = Pick<
  Channel,
  | 'code'
  | 'label'
  | 'catalog_code'
  | 'locales_from'
  | 'currencies_from'
  | 'locale_codes'
  | 'currency_codes'
>;

export type ChannelChange = {
  code: string;
  label: string;
  addedLocales: string[];
  removedLocales: string[];
  /** Null when they stay the same; an empty list is any currency */
  currencies: { before: string[]; after: string[] } | null;
};

const without = (codes: readonly string[], others: readonly string[]) =>
  codes.filter(code => !others.includes(code));

/** What saving other languages and currencies on a catalog does to its channels. */
export const marketChanges = (
  channels: readonly Follower[],
  catalog: string,
  next: Codes
): { affected: ChannelChange[]; unaffected: number } => {
  const own = channels.filter(channel => channel.catalog_code === catalog);
  const affected = own.flatMap((channel): ChannelChange[] => {
    const locales = channel.locales_from === 'catalog' ? next.locale_codes : channel.locale_codes;
    const currencies =
      channel.currencies_from === 'catalog' ? next.currency_codes : channel.currency_codes;
    const addedLocales = without(locales, channel.locale_codes);
    const removedLocales = without(channel.locale_codes, locales);
    const sameCurrencies =
      without(currencies, channel.currency_codes).length === 0 &&
      without(channel.currency_codes, currencies).length === 0;
    if (addedLocales.length === 0 && removedLocales.length === 0 && sameCurrencies) return [];
    return [
      {
        code: channel.code,
        label: channel.label,
        addedLocales,
        removedLocales,
        currencies: sameCurrencies ? null : { before: channel.currency_codes, after: currencies }
      }
    ];
  });
  return { affected, unaffected: own.length - affected.length };
};
