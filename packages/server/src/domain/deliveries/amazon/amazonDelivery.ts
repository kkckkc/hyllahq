import { createHash } from 'node:crypto';
import type { AmazonProductTypeMapping } from '@hyllahq/api-types/amazon';
import type { DeliveryRejection } from '@hyllahq/api-types/deliveriesContract';
import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../../db/database';
import { exportChannel } from '../../channels/channelExport';
import { PermanentJobError } from '../../jobs/jobRetry';
import type { ChannelDb } from '../../locales/db/localesDatabase';
import {
  type ExportedEntity,
  exportEntityValues,
  exportExtras,
  loadExportShaping
} from '../../variants/flattenExport';
import { valueReachOf } from '../../workspace/recordAccess';
import type { AmazonItemDb, DeliveryTargetDb } from '../db/deliveriesDatabase';
import { validateDelivery } from '../deliveryValidation';
import { type AmazonRole, buildListing, channelFieldOf, mappingOf } from './amazonItem';
import { replaceAmazonRejections } from './amazonRejections';
import { loadProductType, validateAttributes } from './amazonSchema';
import type { ListingBody, ListingPatch, SpApiClient, SubmissionResult } from './spApiClient';

/** Stores the outcome of one listing, so that a delivery tried again does not send it again. */
export type Commit = (store: (tx: DatabaseAdapter) => Promise<void>) => Promise<unknown>;

type Listing = {
  entity: ExportedEntity;
  sku: string;
  parentSku: string | null;
  productType: string;
  content: Record<string, unknown>;
  offer: Record<string, unknown>;
  /** Stands for a family of variants, and is no record the channel exports on its own. */
  isParent: boolean;
};

/** Keys in a set order, so that the same content always hashes the same. */
const stable = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stable);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => [key, stable(item)])
  );
};

export const hashOf = (value: unknown) =>
  createHash('sha256')
    .update(JSON.stringify(stable(value)))
    .digest('hex');

/** What is sent to list a record. */
export const listingBodyOf = ({
  productType,
  content,
  offer
}: Pick<Listing, 'productType' | 'content' | 'offer'>): ListingBody => ({
  productType,
  requirements: 'LISTING',
  attributes: { ...content, ...offer }
});

const settingsOf = (target: DeliveryTargetDb) => {
  if (target.amazon === null) throw new PermanentJobError('The target has no Amazon settings');
  return target.amazon;
};

/**
 * The listings a target should hold now, parents before their variants, and what keeps a record
 * from being one.
 */
export const prepareAmazonListings = async ({
  db,
  target,
  channel,
  access,
  client,
  publicAppUrl,
  rootIds
}: {
  db: DatabaseAdapter;
  target: DeliveryTargetDb;
  channel: ChannelDb;
  access: Access;
  client: SpApiClient;
  publicAppUrl?: string | undefined;
  /** Only these products, when given. */
  rootIds?: readonly string[] | undefined;
}) => {
  const settings = settingsOf(target);
  const exported = await exportChannel(db, channel, target.locale, access, rootIds);
  const ruled = validateDelivery(exported, target.validation_rules);
  const rejections: DeliveryRejection[] = [...ruled.rejections];
  const shaping = await loadExportShaping(db, channel, target.locale);
  const reachFor = await valueReachOf(db, access, target.workspace_id);

  const schemas = new Map<string, ReturnType<typeof loadProductType>>();
  const schemaOf = (productType: string) => {
    let schema = schemas.get(productType);
    if (schema === undefined) {
      schema = loadProductType(db, client, target, productType);
      schemas.set(productType, schema);
    }
    return schema;
  };

  const skus = new Set<string>();
  /** The listing of a record, or undefined when something is wrong with it. */
  const listingOf = async (
    entity: ExportedEntity,
    mapping: AmazonProductTypeMapping,
    role: AmazonRole
  ): Promise<Listing | undefined> => {
    const id = entity.entity_id;
    const reject = (field: string, code: 'required' | 'duplicate') => {
      rejections.push({ entity_id: id, field, reason: { code } });
      return undefined;
    };
    const raw = settings.sku_field === null ? id : entity.values[settings.sku_field];
    // A parent often has no SKU of its own
    const sku = String(raw ?? (role.kind === 'parent' ? id : '')).trim();
    if (sku === '') return reject(settings.sku_field!, 'required');
    if (skus.has(sku)) return reject(settings.sku_field ?? 'sku', 'duplicate');
    const schema = await schemaOf(mapping.product_type);
    const { content, offer } = buildListing({
      entity,
      mapping,
      schema,
      settings,
      role,
      publicAppUrl
    });
    const found = validateAttributes(
      schema,
      id,
      { ...content, ...offer },
      channelFieldOf(settings, mapping)
    );
    if (found.length > 0) {
      rejections.push(...found);
      return undefined;
    }
    skus.add(sku);
    return {
      entity,
      sku,
      parentSku: role.kind === 'child' ? role.parentSku : null,
      productType: mapping.product_type,
      content,
      offer,
      isParent: role.kind === 'parent'
    };
  };

  const parents = new Map<string, Listing | undefined>();
  const singles: Listing[] = [];
  const children: Listing[] = [];
  for (const entity of ruled.accepted) {
    const mapping = mappingOf(settings, entity);
    if (mapping === undefined) {
      rejections.push({
        entity_id: entity.entity_id,
        field: 'product_type',
        reason: { code: 'required' }
      });
      continue;
    }
    const rootId = entity.group_id;
    const theme = mapping.variation_theme;
    if (rootId === undefined || theme === null) {
      const listing = await listingOf(entity, mapping, { kind: 'single' });
      if (listing) singles.push(listing);
      continue;
    }
    if (!parents.has(rootId)) {
      const readable = await reachFor(rootId);
      const root: ExportedEntity = {
        entity_id: rootId,
        level: 0,
        values: await exportEntityValues(db, shaping, rootId, readable),
        ...(await exportExtras(db, shaping, rootId, rootId, readable))
      };
      parents.set(rootId, await listingOf(root, mapping, { kind: 'parent', theme }));
    }
    const parent = parents.get(rootId);
    if (parent === undefined) {
      rejections.push({
        entity_id: entity.entity_id,
        field: 'parent_sku',
        reason: { code: 'required' }
      });
      continue;
    }
    const listing = await listingOf(entity, mapping, {
      kind: 'child',
      theme,
      parentSku: parent.sku
    });
    if (listing) children.push(listing);
  }

  return {
    listings: [
      // A parent whose variants are all held back is not sent
      ...([...parents.values()].filter(
        parent => parent !== undefined && children.some(child => child.parentSku === parent.sku)
      ) as Listing[]),
      ...children,
      ...singles
    ],
    rejections,
    rejectedRecords: new Set(rejections.map(item => item.entity_id)).size
  };
};

/** Sends the listings that are new or changed; only price and stock where only they did. */
export const sendAmazonListings = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  client: SpApiClient,
  listings: readonly Listing[],
  commit: Commit
) => {
  const known = new Map(
    (await db.deliveries.listAmazonItems(target.id)).map(item => [item.entity_id, item])
  );
  const held: ExportedEntity[] = [];
  let records = 0;
  let bytes = 0;
  for (const listing of listings) {
    const { entity, sku, productType, content, offer, parentSku } = listing;
    let before = known.get(entity.entity_id);
    if (before && before.sku !== sku && before.status !== 'deleted') {
      const deleted = await client.deleteListing(before.sku);
      if (!deleted.accepted) {
        throw new PermanentJobError(
          `Amazon did not delete ${before.sku}: ${deleted.issues[0]?.message ?? 'no reason given'}`
        );
      }
      before = { ...before, content_hash: '' };
    }
    // Which parts of the offer there are is part of the content: a patch cannot take one away
    const { marketplace_id, seller_id } = settingsOf(target);
    const contentHash = hashOf({
      account: [marketplace_id, seller_id],
      sku,
      productType,
      content,
      offer: Object.keys(offer)
    });
    const offerHash = hashOf(offer);
    const changed = before?.content_hash !== contentHash;
    if (!changed && before!.offer_hash === offerHash) {
      if (!listing.isParent) held.push(entity);
      continue;
    }
    let body: ListingBody | ListingPatch;
    let result: SubmissionResult;
    if (changed) {
      body = listingBodyOf(listing);
      result = await client.putListing(sku, body);
    } else {
      body = {
        productType,
        patches: Object.entries(offer).map(([name, value]) => ({
          op: 'replace',
          path: `/attributes/${name}`,
          value
        }))
      };
      result = await client.patchListing(sku, body);
    }
    bytes += Buffer.byteLength(JSON.stringify(body));
    const refused = !result.accepted;
    if (!refused) {
      records++;
      if (!listing.isParent) held.push(entity);
    }
    const item: AmazonItemDb = {
      target_id: target.id,
      entity_id: entity.entity_id,
      workspace_id: target.workspace_id,
      sku,
      parent_sku: parentSku,
      product_type: productType,
      asin: before?.asin ?? null,
      // A refused listing is sent again, as what refused it may have been put right at Amazon
      content_hash: refused ? '' : contentHash,
      offer_hash: refused ? '' : offerHash,
      status: refused ? 'invalid' : 'accepted',
      issues: result.issues,
      rejection_ids: before?.rejection_ids ?? [],
      sent_at: new Date(),
      checked_at: null
    };
    await commit(async tx => {
      // What an accepted listing is rejected for stays until Amazon is asked again
      if (refused || before?.status === 'invalid') {
        item.rejection_ids = await replaceAmazonRejections(
          tx,
          target,
          item,
          refused ? result.issues : []
        );
      }
      await tx.deliveries.saveAmazonItem(item);
    });
  }
  return { held, records, bytes };
};

/** Deletes the listings of the archived records, and then of parents left without variants. */
export const deleteAmazonListings = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  client: SpApiClient,
  archived: ReadonlySet<string>,
  commit: Commit
) => {
  const items = (await db.deliveries.listAmazonItems(target.id)).filter(
    item => item.status !== 'deleted'
  );
  const gone = new Set<AmazonItemDb>();
  const remove = async (item: AmazonItemDb) => {
    const result = await client.deleteListing(item.sku);
    if (!result.accepted) {
      throw new PermanentJobError(
        `Amazon did not delete ${item.sku}: ${result.issues[0]?.message ?? 'no reason given'}`
      );
    }
    gone.add(item);
    await commit(async tx => {
      await tx.deliveries.saveAmazonItem({
        ...item,
        content_hash: '',
        offer_hash: '',
        status: 'deleted',
        issues: [],
        rejection_ids: await replaceAmazonRejections(tx, target, item, [])
      });
    });
  };
  for (const item of items.filter(one => archived.has(one.entity_id))) await remove(item);
  const orphans = items.filter(
    item =>
      !gone.has(item) &&
      items.some(child => child.parent_sku === item.sku) &&
      items.every(child => child.parent_sku !== item.sku || gone.has(child))
  );
  for (const item of orphans) await remove(item);
};
