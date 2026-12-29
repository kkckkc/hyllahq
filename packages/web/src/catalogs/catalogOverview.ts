import type { CatalogReadiness } from '@hyllahq/api-types/catalogsContract';
import type { CatalogSearch } from '../catalog/catalogSearch';

/**
 * The record list with what a catalog counts: its records that are not archived and, given a channel
 * and locale, only those that lack a value required for them.
 */
export const catalogRecordsSearch = (
  catalog: string,
  incomplete?: { channel: string; locale: string }
): CatalogSearch => ({
  filter: {
    match: 'all',
    conditions: [
      { field: 'catalog', op: 'any_of', values: [catalog] },
      { field: 'status', op: 'none_of', values: ['archived'] },
      ...(incomplete ? [{ field: 'completeness' as const, ...incomplete, max: 99 }] : [])
    ]
  },
  // Also shows how complete each record is
  ...(incomplete && {
    completenessChannel: incomplete.channel,
    completenessLocale: incomplete.locale
  })
});

export type ReadinessLanguage = {
  locale: string;
  channels: {
    channel: string;
    records: number;
    complete: number;
    /** The record types with products that lack a value */
    incomplete: { entityTypeId: string; products: number }[];
  }[];
};

/** How complete a catalog is by language, and in each by channel, over all record types. */
export const readinessByLanguage = (rows: readonly CatalogReadiness[]): ReadinessLanguage[] =>
  [...Map.groupBy(rows, row => row.locale)].map(([locale, ofLocale]) => ({
    locale,
    channels: [...Map.groupBy(ofLocale, row => row.channel)].map(([channel, types]) => ({
      channel,
      records: types.reduce((sum, row) => sum + row.records, 0),
      complete: types.reduce((sum, row) => sum + row.complete, 0),
      incomplete: types
        .filter(row => row.incomplete_products > 0)
        .map(row => ({ entityTypeId: row.entity_type_id, products: row.incomplete_products }))
    }))
  }));
