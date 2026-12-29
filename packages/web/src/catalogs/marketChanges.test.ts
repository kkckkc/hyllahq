import { describe, expect, it } from 'vitest';
import { marketChanges } from './marketChanges';

const channel = (
  code: string,
  from: 'catalog' | 'channel',
  catalog_code: string | null = 'se'
) => ({
  code,
  label: code,
  catalog_code,
  locales_from: from,
  currencies_from: from,
  locale_codes: ['en', 'sv'],
  currency_codes: ['SEK']
});

describe('marketChanges', () => {
  const channels = [
    channel('web', 'catalog'),
    channel('print', 'channel'),
    channel('other', 'catalog', 'no')
  ];

  it('says what the channels that follow the catalog gain and lose', () => {
    expect(
      marketChanges(channels, 'se', { locale_codes: ['sv', 'fi'], currency_codes: ['EUR', 'SEK'] })
    ).toEqual({
      affected: [
        {
          code: 'web',
          label: 'web',
          addedLocales: ['fi'],
          removedLocales: ['en'],
          currencies: { before: ['SEK'], after: ['EUR', 'SEK'] }
        }
      ],
      unaffected: 1
    });
  });

  it('leaves out channels that end up with what they had', () => {
    expect(
      marketChanges(channels, 'se', { locale_codes: ['sv', 'en'], currency_codes: ['SEK'] })
    ).toEqual({ affected: [], unaffected: 2 });
  });

  it('counts a channel that follows only one of the two', () => {
    const half = { ...channel('web', 'channel'), currencies_from: 'catalog' as const };
    const { affected } = marketChanges([half], 'se', { locale_codes: [], currency_codes: [] });
    expect(affected).toEqual([
      {
        code: 'web',
        label: 'web',
        addedLocales: [],
        removedLocales: [],
        currencies: { before: ['SEK'], after: [] }
      }
    ]);
  });
});
