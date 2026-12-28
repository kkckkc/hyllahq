import { type DeliveryRejection, isFeedFormat } from '@hyllahq/api-types/deliveriesContract';
import type { PublicationOptions } from '@hyllahq/api-types/releasesContract';
import type { DatabaseAdapter } from '../../db/database';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { applyTemplate } from '../deliveries/deliveryTemplate';
import { checkDelivery } from '../deliveries/deliveryValidation';
import { layoutOf } from '../deliveries/fastPathPlan';
import type { ListingDb } from '../listings/db/listingsDatabase';
import type { ExportedEntity } from '../variants/flattenExport';
import { fingerprint } from './fingerprint';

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
): Promise<HeldState> => {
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

/**
 * What the target receives of a record, apart from the fields that updates of the fast path send:
 * those change between releases without a release being behind.
 */
export const receivedRow = (
  target: Pick<DeliveryTargetDb, 'format' | 'output_template' | 'fast_path'>,
  row: ExportedEntity
) => {
  const fast = new Set(target.fast_path?.fields);
  const values = Object.fromEntries(
    Object.entries(row.values).filter(([field]) => !fast.has(field))
  );
  if (isFeedFormat(target.format)) return { ...row, values };
  const { group_id: _group, options: _options, images: _images, ...plain } = row;
  return target.output_template === null
    ? { ...plain, values }
    : applyTemplate(target.output_template, { ...plain, values }, target.format);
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
    .map(({ row }) => row);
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
  rootOf: RootOf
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
          received(listing.row) === received(row)
        );
      });
    return same ? [] : group;
  });
};

/** What a release sends a target, of the rows it may be sent, and what the target then holds. */
export const planTarget = (
  target: DeliveryTargetDb,
  { run, held }: HeldState,
  rows: readonly ExportedEntity[],
  rootOf: RootOf,
  { send }: Pick<PublicationOptions, 'send'>
) => {
  const complete = isFeedFormat(target.format);
  const changed = changedRows(target, held, rows, rootOf);
  const sent = complete || send === 'everything' ? rows : changed;
  const merged = complete
    ? mergeHeld(target, held, rows, rootOf, true)
    : { rows: null, duplicates: [] };
  const removed = goneVariants(held, sent, rootOf).length + merged.duplicates.length;
  const after = new Set([...held, ...sent].map(row => row.entity_id)).size - removed;
  return {
    entity_ids: sent.map(row => row.entity_id),
    duplicates: merged.duplicates,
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
  target: Pick<DeliveryTargetDb, 'format'>,
  { run, held }: HeldState,
  products: ReadonlySet<string>
) => {
  const gone = held.filter(listing => products.has(listing.root_id));
  return {
    entity_ids: gone.map(listing => listing.entity_id),
    products: new Set(gone.map(listing => listing.root_id)),
    held_run: run,
    complete: isFeedFormat(target.format),
    first: held.length === 0,
    unchanged: 0,
    removed: gone.length,
    held_after: held.length - gone.length
  };
};
