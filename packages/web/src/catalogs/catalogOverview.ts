import type { CatalogReadiness } from '@hyllahq/api-types/catalogsContract';
import type { Rule } from '@hyllahq/api-types/rulesContract';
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

/** A value a rule sets in a catalog where a record has none of its own. */
export type CatalogDefault = {
  rule: Pick<Rule, 'id' | 'code' | 'name' | 'status' | 'entity_type_id'>;
  /** By language when it has one for each; under '' when it is the same for all */
  values: [locale: string, value: unknown][];
};

/** The defaults that rules set for the attribute in the catalog, also those that are not active. */
export const catalogDefaults = (
  rules: readonly Rule[],
  catalog: string,
  attributeId: string
): CatalogDefault[] =>
  rules
    .filter(({ catalogs }) => catalogs.includes(catalog))
    .flatMap(rule =>
      rule.actions.flatMap(action =>
        action.kind === 'default' && action.attribute_id === attributeId
          ? [{ rule, values: action.values ? Object.entries(action.values) : [['', action.value]] }]
          : []
      )
    );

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
