import { type FeedFormat, isFeedFormat } from '@hyllahq/api-types/deliveriesContract';
import { fieldsOfTemplate } from '@hyllahq/api-types/channelTemplate';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { sourceOfColumn } from '../deliveries/deliveryTemplate';
import { withFastValues } from '../deliveries/fastPathPlan';
import type { ListingDb } from '../listings/db/listingsDatabase';
import type { ExportedEntity } from '../variants/flattenExport';

/** What each feed calls its price and availability. */
const FEED_NAMES: Record<FeedFormat, readonly string[]> = {
  google_xml: [
    'price',
    'sale_price',
    'sale_price_effective_date',
    'availability',
    'availability_date'
  ],
  openai_jsonl: ['price', 'sale_price', 'availability'],
  bmecat_xml: ['price', 'price_amount', 'price_currency', 'price_quantity']
};

/**
 * The fields of an exported record, such as price and stock, that a rollback leaves as the target
 * holds them: those that updates of their own send, and those a feed takes its price from.
 */
export const keptFields = ({
  format,
  fast_path,
  output_template
}: Pick<DeliveryTargetDb, 'format' | 'fast_path' | 'output_template'>): string[] => {
  const kept = new Set(fast_path?.fields);
  if (isFeedFormat(format)) {
    const names = FEED_NAMES[format];
    if (output_template === null) for (const name of names) kept.add(name);
    for (const column of output_template ?? []) {
      const { name } = column;
      const source = sourceOfColumn(column);
      // Dots make nested attributes
      if (!names.includes(name.split('.')[0]!)) continue;
      if (source.type === 'field') kept.add(source.field);
      if (source.type === 'template') {
        for (const field of fieldsOfTemplate(source.template)) kept.add(field);
      }
    }
  }
  return [...kept].sort();
};

/** The records as they are sent or restored: with what a target holds of the fields it keeps. */
export const keepHeld =
  (kept: readonly string[], held: ReadonlyMap<string, Pick<ListingDb, 'row'>>) =>
  (row: ExportedEntity): ExportedEntity => {
    const listing = held.get(row.entity_id);
    return listing === undefined || kept.length === 0
      ? row
      : withFastValues(row, listing.row, { fields: [...kept] });
  };
