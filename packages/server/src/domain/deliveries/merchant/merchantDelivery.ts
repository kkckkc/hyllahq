import type { DeliveryRejection } from '@hyllahq/api-types/deliveriesContract';
import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../../db/database';
import { exportChannel } from '../../channels/channelExport';
import { PermanentJobError } from '../../jobs/jobRetry';
import type { ChannelDb } from '../../locales/db/localesDatabase';
import type { ListingDb } from '../../listings/db/listingsDatabase';
import type { ExportedEntity } from '../../variants/flattenExport';
import type { DeliveryTargetDb } from '../db/deliveriesDatabase';
import { replaceItemRejections } from '../itemRejections';
import { DeliveryError } from '../deliveryErrors';
import { exportOptionsOf, withLinkUrls } from '../linkValues';
import { checkDelivery } from '../deliveryValidation';
import { feedItem } from '../googleFeed';
import type { MerchantClient, MerchantIssue, MerchantProductInput } from './merchantApiClient';
import { merchantProduct } from './merchantProduct';

const MAX_MESSAGE = 1000;

export type MerchantListing = { entity: ExportedEntity; product: MerchantProductInput };

const settingsOf = (target: DeliveryTargetDb) => {
  if (target.merchant === null) {
    throw new PermanentJobError('The target has no Merchant Center settings');
  }
  return target.merchant;
};

/** What Google said about a product, as what a record is held back for. */
const rejectionsOf = (entityId: string, issues: readonly MerchantIssue[]): DeliveryRejection[] =>
  issues.map(({ field, message }) => ({
    entity_id: entityId,
    field: field ?? 'product',
    reason: { code: 'refused', message: message.slice(0, MAX_MESSAGE) }
  }));

/** The offer ids that the target has other records under than those given. */
export const takenOfferIds = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  entities: readonly ExportedEntity[]
): Promise<ReadonlySet<string>> => {
  const { content_language, feed_label } = settingsOf(target);
  const own = new Set(entities.map(entity => entity.entity_id));
  return new Set(
    (await db.deliveries.listMerchantItems(target.id))
      .filter(
        item =>
          !own.has(item.entity_id) &&
          item.status !== 'deleted' &&
          item.content_language === content_language &&
          item.feed_label === feed_label
      )
      .map(item => item.offer_id)
  );
};

/** The records whose offer id is not free. */
export const rejectTakenOffers = (
  target: DeliveryTargetDb,
  entities: readonly ExportedEntity[],
  taken: ReadonlySet<string>
) =>
  entities
    .filter(entity => taken.has(String(feedItem(entity, target.output_template)['id'])))
    .map(
      ({ entity_id }): DeliveryRejection => ({
        entity_id,
        field: 'id',
        reason: { code: 'duplicate' }
      })
    );

/**
 * The products of the records, and what keeps a record from being one: the rules of the target, and
 * what Google requires of a product.
 */
export const buildMerchantProducts = (
  target: DeliveryTargetDb,
  entities: ExportedEntity[],
  publicAppUrl: string | undefined
) => {
  const settings = settingsOf(target);
  const { accepted, rejections } = checkDelivery(entities, target);
  if (publicAppUrl === undefined && accepted.some(entity => entity.images !== undefined)) {
    throw new DeliveryError(
      'The installation cannot link to images: PUBLIC_APP_URL is not set',
      true
    );
  }
  return {
    products: accepted.map(
      (entity): MerchantListing => ({
        entity,
        product: merchantProduct(
          withLinkUrls(entity, publicAppUrl),
          target.output_template,
          settings,
          publicAppUrl ?? ''
        )
      })
    ),
    rejections,
    rejectedRecords: new Set(rejections.map(item => item.entity_id)).size
  };
};

/**
 * The products a target should hold now, and what keeps a record from being one: the rules of the
 * target, and what Google requires of a product.
 */
export const prepareMerchantProducts = async ({
  db,
  target,
  channel,
  access,
  publicAppUrl,
  rootIds
}: {
  db: DatabaseAdapter;
  target: DeliveryTargetDb;
  channel: ChannelDb;
  access: Access;
  publicAppUrl?: string | undefined;
  /** Only these products, when given. */
  rootIds?: readonly string[] | undefined;
}) =>
  buildMerchantProducts(
    target,
    await exportChannel(db, channel, target.locale, access, rootIds, exportOptionsOf(target)),
    publicAppUrl
  );

/**
 * Puts the products in the data source, one request each. What Google refuses is reported for the
 * record and left out of `held`; the rest of the delivery goes on.
 */
export const sendMerchantProducts = async (
  client: MerchantClient,
  products: readonly MerchantListing[],
  /** Called now and then, so that a long delivery keeps its lease. */
  alive: () => Promise<unknown>
) => {
  const held: MerchantListing[] = [];
  const rejections: DeliveryRejection[] = [];
  let bytes = 0;
  for (const [index, { entity, product }] of products.entries()) {
    const result = await client.insertProduct(product);
    if (result.accepted) {
      held.push({ entity, product });
      bytes += Buffer.byteLength(JSON.stringify(product));
    } else {
      rejections.push(...rejectionsOf(entity.entity_id, result.issues));
    }
    if ((index + 1) % 50 === 0) await alive();
  }
  return { held, rejections, records: held.length, bytes };
};

/** Takes the products of archived records out of the data source. */
export const deleteMerchantProducts = async (
  target: DeliveryTargetDb,
  client: MerchantClient,
  archived: readonly ListingDb[],
  alive: () => Promise<unknown>
) => {
  const { content_language, feed_label } = settingsOf(target);
  for (const [index, listing] of archived.entries()) {
    // The id is the one the product was sent with, which a template may have changed
    const offerId = String(
      feedItem(listing.row, target.output_template)['id'] ?? listing.entity_id
    );
    const result = await client.deleteProduct({
      offerId,
      contentLanguage: content_language,
      feedLabel: feed_label
    });
    if (!result.accepted) {
      throw new PermanentJobError(
        `Google did not delete ${offerId}: ${result.issues[0]?.message ?? 'no reason given'}`
      );
    }
    if ((index + 1) % 50 === 0) await alive();
  }
};

/**
 * Keeps what a delivery put in Merchant Center, for Google to be asked about. How a product stood
 * before holds until then. Call it in a transaction.
 */
export const saveMerchantItems = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  runId: string,
  products: readonly MerchantListing[]
) => {
  const known = new Map(
    (await db.deliveries.listMerchantItems(target.id))
      .filter(item => item.status !== 'deleted')
      .map(item => [item.entity_id, item])
  );
  const now = new Date();
  for (const { entity, product } of products) {
    const before = known.get(entity.entity_id);
    await db.deliveries.saveMerchantItem({
      target_id: target.id,
      entity_id: entity.entity_id,
      workspace_id: target.workspace_id,
      offer_id: product.offerId,
      content_language: product.contentLanguage,
      feed_label: product.feedLabel,
      run_id: runId,
      status: before?.status ?? 'sent',
      issues: before?.issues ?? [],
      rejection_ids: before?.rejection_ids ?? [],
      sent_at: now,
      checked_at: before?.checked_at ?? null
    });
  }
};

/** How long a product is left alone while it is the same: Google drops those that are not renewed. */
export const RENEW_AFTER_MS = 7 * 86_400_000;

/** Whether a product was sent so long ago that all are to be sent again. */
export const merchantItemsExpire = async (db: DatabaseAdapter, target: DeliveryTargetDb) =>
  (await db.deliveries.listMerchantItems(target.id)).some(
    item => item.status !== 'deleted' && item.sent_at.getTime() < Date.now() - RENEW_AFTER_MS
  );

/** Keeps that products are deleted, and clears what they were rejected for. In a transaction. */
export const markMerchantItemsDeleted = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  entityIds: ReadonlySet<string>
) => {
  const items = (await db.deliveries.listMerchantItems(target.id)).filter(
    item => item.status !== 'deleted' && entityIds.has(item.entity_id)
  );
  await replaceItemRejections(
    db,
    target,
    items.map(item => ({ ...item, found: [] }))
  );
  for (const item of items) {
    await db.deliveries.saveMerchantItem({
      ...item,
      status: 'deleted',
      issues: [],
      rejection_ids: []
    });
  }
};
