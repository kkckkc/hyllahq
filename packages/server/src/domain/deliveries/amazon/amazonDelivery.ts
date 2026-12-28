import { createHash } from 'node:crypto';
import type { AmazonIssue, AmazonProductTypeMapping } from '@hyllahq/api-types/amazon';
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
import type { AmazonItemDb, DeliveryRunDb, DeliveryTargetDb } from '../db/deliveriesDatabase';
import { validateDelivery } from '../deliveryValidation';
import {
  type AmazonRole,
  amazonFieldOf,
  buildListing,
  channelFieldOf,
  mappingOf
} from './amazonItem';
import { replaceAmazonRejections } from './amazonRejections';
import { loadProductType, type SchemaNode, validateAttributes } from './amazonSchema';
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

/** Reads the schema of each product type once. */
export const amazonSchemas = (
  db: DatabaseAdapter,
  client: SpApiClient,
  target: DeliveryTargetDb
) => {
  const schemas = new Map<string, Promise<SchemaNode>>();
  return (productType: string) => {
    let schema = schemas.get(productType);
    if (schema === undefined) {
      schema = loadProductType(db, client, target, productType);
      schemas.set(productType, schema);
    }
    return schema;
  };
};

/** The root of a variant as the release froze it. */
export const frozenParent = async (
  rootId: string,
  { parent }: ExportedEntity
): Promise<ExportedEntity | undefined> =>
  parent === undefined ? undefined : { ...parent, entity_id: rootId, level: 0 };

/**
 * The SKUs that the target lists other records by than those given. A record that takes one over
 * would lose its listing when the other record is taken off.
 */
export const takenSkus = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  entities: readonly ExportedEntity[]
): Promise<ReadonlySet<string>> => {
  const own = new Set(entities.flatMap(entity => [entity.entity_id, entity.group_id]));
  const listed = new Set((await db.listings.listed(target.id)).map(row => row.entity_id));
  return new Set(
    (await db.deliveries.listAmazonItems(target.id))
      .filter(
        ({ entity_id, status }) =>
          !own.has(entity_id) &&
          status !== 'deleted' &&
          // Refused, and never on Amazon
          (status !== 'invalid' || listed.has(entity_id))
      )
      .map(item => item.sku)
  );
};

/**
 * The listings of the records, parents before their variants, and what keeps a record from being
 * one.
 */
export const buildAmazonListings = async ({
  target,
  entities,
  parentOf,
  schemaOf,
  publicAppUrl,
  taken = new Set()
}: {
  target: DeliveryTargetDb;
  entities: ExportedEntity[];
  /** The root of the variant; undefined when it is not known */
  parentOf: (rootId: string, variant: ExportedEntity) => Promise<ExportedEntity | undefined>;
  schemaOf: (productType: string) => Promise<SchemaNode>;
  publicAppUrl?: string | undefined;
  /** SKUs that are not free */
  taken?: ReadonlySet<string>;
}) => {
  const settings = settingsOf(target);
  const ruled = validateDelivery(entities, target.validation_rules);
  const rejections: DeliveryRejection[] = [...ruled.rejections];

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
    if (skus.has(sku) || taken.has(sku)) return reject(settings.sku_field ?? 'sku', 'duplicate');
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
      const root = await parentOf(rootId, entity);
      parents.set(rootId, root && (await listingOf(root, mapping, { kind: 'parent', theme })));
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

/** The listings a target should hold now, and what keeps a record from being one. */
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
  const entities = await exportChannel(db, channel, target.locale, access, rootIds);
  const shaping = await loadExportShaping(db, channel, target.locale);
  const reachFor = await valueReachOf(db, access, target.workspace_id);
  return buildAmazonListings({
    target,
    entities,
    schemaOf: amazonSchemas(db, client, target),
    publicAppUrl,
    parentOf: async rootId => {
      const readable = await reachFor(rootId);
      return {
        entity_id: rootId,
        level: 0,
        values: await exportEntityValues(db, shaping, rootId, readable),
        ...(await exportExtras(db, shaping, rootId, rootId, readable))
      };
    }
  });
};

/** Of everything in a listing but its price and stock. */
const contentHashOf = (
  target: DeliveryTargetDb,
  { sku, productType, content, offer }: Pick<Listing, 'sku' | 'productType' | 'content' | 'offer'>
) => {
  const { marketplace_id, seller_id } = settingsOf(target);
  // Which parts of the offer there are is part of the content: a patch cannot take one away
  return hashOf({
    account: [marketplace_id, seller_id],
    sku,
    productType,
    content,
    offer: Object.keys(offer)
  });
};

/** The records whose listing, or that of their parent, is no longer as Amazon was sent it. */
export const outdatedListings = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  listings: readonly Listing[]
): Promise<ReadonlySet<string>> => {
  const known = new Map(
    (await db.deliveries.listAmazonItems(target.id)).map(item => [item.entity_id, item])
  );
  const changed = listings.filter(
    listing => known.get(listing.entity.entity_id)?.content_hash !== contentHashOf(target, listing)
  );
  const parents = new Set(changed.filter(one => one.isParent).map(one => one.sku));
  return new Set(
    [
      ...changed,
      ...listings.filter(({ parentSku }) => parentSku !== null && parents.has(parentSku))
    ].map(listing => listing.entity.entity_id)
  );
};

const MAX_MESSAGE = 1000;

/** What Amazon refused a listing for, as what its record is held back for. */
const refusalsOf = (
  target: DeliveryTargetDb,
  entityId: string,
  productType: string,
  issues: readonly AmazonIssue[]
): DeliveryRejection[] => {
  const errors = issues.filter(issue => issue.severity === 'ERROR');
  const found = errors.length > 0 ? errors : [{ attributes: [], message: '' }];
  return found.map(({ attributes: [attribute], message }) => ({
    entity_id: entityId,
    field: attribute === undefined ? 'listing' : amazonFieldOf(target, productType)(attribute),
    reason: { code: 'refused', message: message.slice(0, MAX_MESSAGE) }
  }));
};

/** Sends the listings that are new or changed; only price and stock where only they did. */
export const sendAmazonListings = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  client: SpApiClient,
  listings: readonly Listing[],
  commit: Commit,
  run: Pick<DeliveryRunDb, 'id' | 'release_id'>
) => {
  const known = new Map(
    (await db.deliveries.listAmazonItems(target.id)).map(item => [item.entity_id, item])
  );
  const held: ExportedEntity[] = [];
  const rejections: DeliveryRejection[] = [];
  let records = 0;
  let bytes = 0;
  for (const listing of listings) {
    const { entity, sku, productType, offer, parentSku } = listing;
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
    const contentHash = contentHashOf(target, listing);
    const offerHash = hashOf(offer);
    const changed = before?.content_hash !== contentHash;
    if (!changed && before!.offer_hash === offerHash) {
      if (!listing.isParent) held.push(entity);
      // What Amazon finds from now on is about this release too
      if (run.release_id !== null && before!.run_id !== run.id) {
        const item = { ...before!, run_id: run.id };
        await commit(tx => tx.deliveries.saveAmazonItem(item));
      }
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
    } else {
      rejections.push(...refusalsOf(target, entity.entity_id, productType, result.issues));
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
      run_id: run.id,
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
  return { held, rejections, records, bytes };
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
