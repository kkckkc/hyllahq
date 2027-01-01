import { isDeepStrictEqual } from 'node:util';
import {
  type DeliveryTemplateColumn,
  type DeliveryValidationRule,
  type FastPath,
  sendsAssets
} from '@hyllahq/api-types/deliveriesContract';
import type { ListingDb } from '../listings/db/listingsDatabase';
import { templatedColumns } from './columnTemplate';
import { fingerprint } from '../releases/fingerprint';
import type { ExportedEntity } from '../variants/flattenExport';
import { assetsFolderOf } from './assetPaths';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';

/** Where a target is sent and in what form; what was sent in another layout is not known there. */
export const layoutOf = (target: DeliveryTargetDb) =>
  fingerprint([
    target.method,
    target.format,
    target.locale,
    target.config,
    target.output_template,
    // Product types are left out: they shape the rest of a listing, not its price and stock
    ...(target.amazon === null
      ? []
      : [
          target.amazon.marketplace_id,
          target.amazon.seller_id,
          target.amazon.sku_field,
          target.amazon.price_field,
          target.amazon.stock_field
        ]),
    ...(target.merchant == null ? [] : [target.merchant]),
    // Left out when there are none, so that what targets were sent before is still known. Columns
    // tell, but not whether they hold links or paths
    ...(assetsFolderOf(target) !== null
      ? [{ assets: target.assets, folder: target.assets_folder }]
      : target.output_template === null && sendsAssets(target)
        ? [{ assets: target.assets }]
        : [])
  ]);

/** Whether a target gets files that hold all the channel has, under the names it has there. */
export const isAutomaticFile = ({
  format,
  output_template
}: Pick<DeliveryTargetDb, 'format' | 'output_template'>) =>
  (format === 'json' || format === 'csv') && output_template === null;

/** The columns whose template reads a field of the fast path, so that they are sent with it. */
export const fastTemplates = (
  template: readonly DeliveryTemplateColumn[] | null,
  { fields }: Pick<FastPath, 'fields'>
): ReadonlySet<string> =>
  new Set(
    templatedColumns(template)
      .filter(column => column.fields.some(field => fields.includes(field)))
      .map(column => column.name)
  );

/** Only the rules about what is sent; the others were for the full delivery to check. */
export const fastPathRules = (
  rules: readonly DeliveryValidationRule[],
  fastPath: FastPath,
  template: DeliveryTargetDb['output_template'] = null
) => {
  const sent = new Set([...fastPath.fields, ...fastPath.key_fields]);
  const columns = fastTemplates(template, fastPath);
  return rules.filter(rule => (rule.of === 'column' ? columns : sent).has(rule.field));
};

const sentValue = (row: Pick<ExportedEntity, 'values'>, field: string): unknown =>
  Object.hasOwn(row.values, field) ? (row.values[field] ?? null) : null;

/** What a field is sent of a row, with what its links are to. */
const sentField = (
  row: Pick<ExportedEntity, 'values' | 'links' | 'texts'>,
  field: string,
  inTemplate: boolean
) => [
  sentValue(row, field),
  row.links?.[field] ?? null,
  // Rows of releases have them also when nothing is sent of them
  (inTemplate && row.texts?.[field]) || null
];

/** A value as it is once stored, which is what it is compared with. */
const asStored = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

/** The records the target holds of which a field of the fast path is no longer as it was sent. */
export const planFastPath = (
  exported: readonly ExportedEntity[],
  listed: readonly Pick<ListingDb, 'entity_id' | 'row'>[],
  { fields }: FastPath,
  /** The fields that the templates of the target read */
  inTemplates: ReadonlySet<string> = new Set()
) => {
  const sent = new Map(listed.map(listing => [listing.entity_id, listing.row]));
  return exported.filter(entity => {
    const before = sent.get(entity.entity_id);
    return (
      before !== undefined &&
      fields.some(
        field =>
          !isDeepStrictEqual(
            asStored(sentField(entity, field, inTemplates.has(field))),
            sentField(before, field, inTemplates.has(field))
          )
      )
    );
  });
};

/** The row the target holds once it has the new values of the fast path. */
export const withFastValues = (
  row: ExportedEntity,
  entity: ExportedEntity,
  { fields }: Pick<FastPath, 'fields'>
): ExportedEntity => {
  const updated = new Set(fields);
  const merged = <T>(before: Record<string, T> = {}, after: Record<string, T> = {}) =>
    Object.fromEntries([
      ...Object.entries(before).filter(([field]) => !updated.has(field)),
      ...Object.entries(after).filter(([field]) => updated.has(field))
    ]);
  return {
    ...row,
    values: merged(row.values, entity.values),
    ...(row.links || entity.links ? { links: merged(row.links, entity.links) } : {}),
    ...(row.texts || entity.texts ? { texts: merged(row.texts, entity.texts) } : {})
  };
};
