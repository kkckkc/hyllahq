import {
  type DeliveryRejection,
  isFeedFormat,
  sendsAssets
} from '@hyllahq/api-types/deliveriesContract';
import { inCurrentNames } from '../deliveries/fieldRenames';
import type { PublicationOptions } from '@hyllahq/api-types/releasesContract';
import type { DatabaseAdapter } from '../../db/database';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { templatedColumns } from '../deliveries/columnTemplate';
import { applyTemplate, columnValue } from '../deliveries/deliveryTemplate';
import { assetsFolderOf } from '../deliveries/assetPaths';
import { assetColumnsOf, withAssetRefs } from '../deliveries/assetValues';
import { withLinkValues, withoutLinks } from '../deliveries/linkValues';
import { checkDelivery } from '../deliveries/deliveryValidation';
import { layoutOf } from '../deliveries/fastPathPlan';
import type { ListingDb } from '../listings/db/listingsDatabase';
import type { ExportedEntity } from '../variants/flattenExport';
import type { RecordChange } from './db/releasesDatabase';
import { fingerprint, stableJson } from './fingerprint';

export type HeldRow = Pick<ListingDb, 'entity_id' | 'root_id' | 'row' | 'layout'>;

/** What a target holds, and the last delivery that decided it. */
export type HeldState = { run: string | null; held: readonly HeldRow[] };

/** The product of a record. */
type RootOf = (entityId: string) => string;

/**
 * What the target holds and keeps: without the records the next delisting takes off. A target that
 * gets complete files in another locale than before holds nothing in it.
 */
export const heldState = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb
): Promise<{ run: string | null; held: readonly ListingDb[] }> => {
  const holding = await db.deliveries.getHolding(target.id);
  const run = holding?.run_id ?? null;
  if (isFeedFormat(target.format) && holding !== null && holding.locale !== target.locale) {
    return { run, held: [] };
  }
  const pending = new Set(
    (await db.listings.pending(target.workspace_id, target.id)).map(listing => listing.entity_id)
  );
  const listed = await db.listings.listed(target.id);
  return { run, held: listed.filter(listing => !pending.has(listing.entity_id)) };
};

/** Whether records are put at the receiver one by one, with their images and groups. */
const listsRecords = (format: DeliveryTargetDb['format']) =>
  format === 'amazon_listings' || format === 'google_merchant';

/**
 * What the target receives of a record, apart from the fields that updates of the fast path send:
 * those change between releases without a release being behind.
 */
export const receivedRow = (
  target: Pick<
    DeliveryTargetDb,
    | 'format'
    | 'method'
    | 'output_template'
    | 'assets'
    | 'assets_folder'
    | 'fast_path'
    | 'renamed_fields'
  >,
  stored: ExportedEntity
) => {
  // Without a layout the names are part of what it receives, so another name is a change. A column
  // that goes by its name can get a field by it too
  const byName =
    target.output_template === null ||
    target.output_template.some(({ source }) => source.type === 'automatic');
  const row = byName ? stored : inCurrentNames(target)(stored);
  const fast = new Set(target.fast_path?.fields);
  const values = Object.fromEntries(
    Object.entries(row.values).filter(([field]) => !fast.has(field))
  );
  const slow = <T>(items: Record<string, T> | undefined) =>
    items && Object.fromEntries(Object.entries(items).filter(([field]) => !fast.has(field)));
  const { parent, links: _links, texts: _texts, assets, ...record } = row;
  const links = slow(row.links);
  const texts = slow(row.texts);
  if (target.format === 'amazon_listings' && parent !== undefined) {
    const kept = Object.entries(parent.values).filter(([field]) => !fast.has(field));
    return { ...record, values, parent: { ...parent, values: Object.fromEntries(kept) } };
  }
  if (listsRecords(target.format) || isFeedFormat(target.format)) {
    // A template can insert what the values do not tell, such as the name of a linked record
    const templated = templatedColumns(target.output_template).map(({ name, source }) => [
      name,
      columnValue(source, { ...record, values, links, texts }, 'json')
    ]);
    return templated.length === 0
      ? { ...record, values }
      : { ...record, values, templated: Object.fromEntries(templated) };
  }
  const { group_id: _group, options: _options, images: _images, ...plain } = record;
  // As in the file, so that another name or URL of a link is a change where it is sent
  const received = withLinkValues(
    { ...plain, values, links },
    target.format === 'csv' ? 'csv' : 'json',
    ''
  );
  const listed = sendsAssets(target)
    ? withAssetRefs({ assets }, '', assetsFolderOf(target)).assets
    : undefined;
  if (target.output_template !== null) {
    return applyTemplate(
      target.output_template,
      { ...received, texts, assets: listed },
      target.format
    );
  }
  if (listed === undefined) return withoutLinks(received);
  return {
    ...withoutLinks(received),
    // What a CSV file leaves out, such as the other renditions, is no change
    assets:
      target.format === 'csv'
        ? Object.fromEntries(
            assetColumnsOf([{ assets: listed }]).map(({ name, cellFor }) => [
              name,
              cellFor({ assets: listed }) ?? ''
            ])
          )
        : listed
  };
};

/**
 * Everything a target that gets complete files holds once it is sent the rows. A held record with
 * the id of another one is left out, as the receiver would refuse it. With `wholeProducts` the rows
 * are all there is of their products, so what is held of them besides goes too.
 */
export const mergeHeld = (
  target: DeliveryTargetDb,
  held: readonly HeldRow[],
  rows: readonly ExportedEntity[],
  rootOf: RootOf,
  wholeProducts: boolean
) => {
  const ids = new Set(rows.map(row => row.entity_id));
  const products = new Set(wholeProducts ? rows.map(row => rootOf(row.entity_id)) : []);
  const kept = held
    .filter(({ entity_id, root_id }) => !ids.has(entity_id) && !products.has(root_id))
    .map(({ row }) => inCurrentNames(target)(row));
  // Those first in the list win
  const duplicates: DeliveryRejection[] = checkDelivery(
    [...rows, ...kept],
    target
  ).rejections.filter(
    ({ entity_id, reason }) => reason.code === 'duplicate' && !ids.has(entity_id)
  );
  const refused = new Set(duplicates.map(rejection => rejection.entity_id));
  return {
    rows: [...rows, ...kept.filter(row => !refused.has(row.entity_id))].sort((a, b) =>
      a.entity_id.localeCompare(b.entity_id)
    ),
    duplicates
  };
};

/** What is held of the products of the rows that is not among the rows. */
export const goneVariants = (
  held: readonly HeldRow[],
  rows: readonly Pick<ExportedEntity, 'entity_id'>[],
  rootOf: RootOf
) => {
  const ids = new Set(rows.map(row => row.entity_id));
  const products = new Set(rows.map(row => rootOf(row.entity_id)));
  return held
    .filter(({ entity_id, root_id }) => products.has(root_id) && !ids.has(entity_id))
    .map(listing => listing.entity_id);
};

/** The rows of the products of which the target would receive something else than it holds. */
const changedRows = (
  target: DeliveryTargetDb,
  held: readonly HeldRow[],
  rows: readonly ExportedEntity[],
  rootOf: RootOf,
  outdated: ReadonlySet<string>
) => {
  const layout = layoutOf(target);
  const before = Map.groupBy(held, listing => listing.root_id);
  const received = (row: ExportedEntity) => fingerprint(receivedRow(target, row));
  return [...Map.groupBy(rows, row => rootOf(row.entity_id))].flatMap(([root, group]) => {
    const known = new Map((before.get(root) ?? []).map(listing => [listing.entity_id, listing]));
    const same =
      known.size === group.length &&
      group.every(row => {
        const listing = known.get(row.entity_id);
        return (
          listing !== undefined &&
          listing.layout === layout &&
          !outdated.has(row.entity_id) &&
          received(listing.row) === received(row)
        );
      });
    return same ? [] : group;
  });
};

/** What the target receives of a record, by the name of each field. */
const receivedFields = (target: DeliveryTargetDb, row: ExportedEntity): Record<string, unknown> => {
  const received = receivedRow(target, row);
  if (
    target.output_template !== null &&
    !isFeedFormat(target.format) &&
    !listsRecords(target.format)
  ) {
    return received;
  }
  const {
    entity_id: _id,
    level: _level,
    group_id: _group,
    failed_checks: _checks,
    values,
    templated,
    ...extras
  } = received as ExportedEntity & { templated?: Record<string, unknown> };
  return { ...extras, ...values, ...templated };
};

/** What the target gets that it does not hold like that, and what goes from it. */
const recordChanges = (
  target: DeliveryTargetDb,
  held: readonly HeldRow[],
  sent: readonly ExportedEntity[],
  removed: readonly string[],
  rootOf: RootOf,
  outdated: ReadonlySet<string>
): RecordChange[] => {
  const layout = layoutOf(target);
  const before = new Map(held.map(listing => [listing.entity_id, listing]));
  const changes: RecordChange[] = [];
  for (const row of sent) {
    const { entity_id } = row;
    const listing = before.get(entity_id);
    const change = { target_id: target.id, product_id: rootOf(entity_id), entity_id };
    if (listing === undefined) {
      changes.push({ ...change, kind: 'added', fields: [] });
      continue;
    }
    const old = receivedFields(target, listing.row);
    const next = receivedFields(target, row);
    const fields = [...new Set([...Object.keys(old), ...Object.keys(next)])]
      .filter(field => stableJson(old[field]) !== stableJson(next[field]))
      .sort()
      .map(field => ({ field, before: old[field] ?? null, after: next[field] ?? null }));
    if (fields.length > 0 || listing.layout !== layout || outdated.has(entity_id)) {
      changes.push({ ...change, kind: 'changed', fields });
    }
  }
  for (const entity_id of new Set(removed)) {
    changes.push({
      target_id: target.id,
      product_id: before.get(entity_id)?.root_id ?? entity_id,
      entity_id,
      kind: 'removed',
      fields: []
    });
  }
  return changes;
};

/** What a release sends a target, of the rows it may be sent, and what the target then holds. */
export const planTarget = (
  target: DeliveryTargetDb,
  { run, held }: HeldState,
  rows: readonly ExportedEntity[],
  rootOf: RootOf,
  { send }: Pick<PublicationOptions, 'send'>,
  /** Records that the settings of the target now make something else of */
  outdated: ReadonlySet<string> = new Set()
) => {
  const complete = isFeedFormat(target.format);
  const changed = changedRows(target, held, rows, rootOf, outdated);
  const sent = complete || send === 'everything' ? rows : changed;
  const merged = complete
    ? mergeHeld(target, held, rows, rootOf, true)
    : { rows: null, duplicates: [] };
  const gone = [
    ...goneVariants(held, sent, rootOf),
    ...merged.duplicates.map(rejection => rejection.entity_id)
  ];
  const removed = gone.length;
  const after = new Set([...held, ...sent].map(row => row.entity_id)).size - removed;
  return {
    entity_ids: sent.map(row => row.entity_id),
    duplicates: merged.duplicates,
    changes: recordChanges(target, held, sent, gone, rootOf, outdated),
    held_run: run,
    complete,
    first: held.length === 0,
    unchanged: rows.length - changed.length,
    removed,
    held_after: after
  };
};

/** What a release that takes products off a target removes from it. */
export const planRemoval = (
  target: Pick<DeliveryTargetDb, 'id' | 'format'>,
  { run, held }: HeldState,
  products: ReadonlySet<string>
) => {
  const gone = held.filter(listing => products.has(listing.root_id));
  return {
    entity_ids: gone.map(listing => listing.entity_id),
    products: new Set(gone.map(listing => listing.root_id)),
    changes: gone.map(
      ({ entity_id, root_id }): RecordChange => ({
        target_id: target.id,
        product_id: root_id,
        entity_id,
        kind: 'removed',
        fields: []
      })
    ),
    held_run: run,
    complete: isFeedFormat(target.format),
    first: held.length === 0,
    unchanged: 0,
    removed: gone.length,
    held_after: held.length - gone.length
  };
};
