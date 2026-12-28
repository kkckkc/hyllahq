import { isDeepStrictEqual } from 'node:util';
import type { AmazonIssue, AmazonSettings } from '@hyllahq/api-types/amazon';
import type { FastPath } from '@hyllahq/api-types/deliveriesContract';
import type { DatabaseAdapter } from '../../../db/database';
import type { ListingDb, SentRow } from '../../listings/db/listingsDatabase';
import type { ExportedEntity } from '../../variants/flattenExport';
import type { AmazonItemDb, DeliveryTargetDb } from '../db/deliveriesDatabase';
import { withFastValues } from '../fastPathPlan';
import { type Commit, hashOf } from './amazonDelivery';
import { buildOffer, OFFER_ATTRIBUTES } from './amazonItem';
import { replaceAmazonRejections } from './amazonRejections';
import type { ListingPatch, SpApiClient } from './spApiClient';

type HeldListing = SentRow & Partial<Pick<ListingDb, 'release_id'>>;

/** The price and stock to patch on a listing that Amazon has. */
export type AmazonOffer = {
  entity: ExportedEntity;
  item: AmazonItemDb;
  /** The attributes to patch. */
  attributes: Record<string, unknown>;
  /** What the target holds of the record once they are accepted. */
  held: HeldListing;
  /** The hash of the whole offer Amazon then has, or `''` when a part of it is not known. */
  offerHash: string;
};

/**
 * The listings of which a chosen price or stock is no longer as Amazon has it. Those a full
 * delivery has yet to send, or to send again, are left to it, and so is a value that is gone, as a
 * patch cannot take one away. Those refused before come last.
 */
export const planAmazonOffers = (
  exported: readonly ExportedEntity[],
  listed: readonly HeldListing[],
  items: readonly AmazonItemDb[],
  settings: AmazonSettings,
  { fields }: Pick<FastPath, 'fields'>
): AmazonOffer[] => {
  const listings = new Map(listed.map(listing => [listing.entity_id, listing]));
  const known = new Map(items.map(item => [item.entity_id, item]));
  const chosen = Object.entries({
    [OFFER_ATTRIBUTES.price]: settings.price_field,
    [OFFER_ATTRIBUTES.stock]: settings.stock_field
  }).flatMap(([attribute, field]) =>
    field !== null && fields.includes(field) ? [{ attribute, field }] : []
  );
  const offers = exported.flatMap((entity): AmazonOffer[] => {
    const listing = listings.get(entity.entity_id);
    const item = known.get(entity.entity_id);
    if (!listing || !item || item.status === 'deleted' || item.content_hash === '') return [];
    const before = buildOffer(listing.row, settings);
    const now = buildOffer(entity, settings);
    // A delivery that stopped halfway or was refused leaves Amazon with something else than the row
    const isKnown = hashOf(before) === item.offer_hash;
    const sent = chosen.filter(
      ({ attribute }) =>
        now[attribute] !== undefined &&
        !(isKnown && isDeepStrictEqual(now[attribute], before[attribute]))
    );
    if (sent.length === 0) return [];
    const attributes = Object.fromEntries(sent.map(({ attribute }) => [attribute, now[attribute]]));
    const row = withFastValues(listing.row, entity, { fields: sent.map(({ field }) => field) });
    const after = buildOffer(row, settings);
    const isWhole = isKnown || Object.keys(after).every(name => Object.hasOwn(attributes, name));
    return [
      {
        entity,
        item,
        attributes,
        held: { ...listing, row },
        offerHash: isWhole ? hashOf(after) : ''
      }
    ];
  });
  return offers.toSorted(
    (a, b) => Number(a.item.offer_hash === '') - Number(b.item.offer_hash === '')
  );
};

const offerAttributes = new Set<string>(Object.values(OFFER_ATTRIBUTES));

/** The issues that a new price or stock leaves as they are: those about the rest of the listing. */
const contentIssues = ({ issues, status }: AmazonItemDb): AmazonIssue[] =>
  issues.filter(({ attributes }) =>
    attributes.length === 0
      ? status !== 'invalid'
      : attributes.some(attribute => !offerAttributes.has(attribute))
  );

/** Patches the price and stock of listings, storing the outcome of each as it is known. */
export const sendAmazonOffers = async (
  target: DeliveryTargetDb,
  client: SpApiClient,
  offers: readonly AmazonOffer[],
  runId: string,
  commit: Commit
) => {
  let records = 0;
  let bytes = 0;
  for (const { item, attributes, held, offerHash } of offers) {
    const body: ListingPatch = {
      productType: item.product_type,
      patches: Object.entries(attributes).map(([name, value]) => ({
        op: 'replace',
        path: `/attributes/${name}`,
        value
      }))
    };
    const { accepted, issues } = await client.patchListing(item.sku, body);
    bytes += Buffer.byteLength(JSON.stringify(body));
    if (accepted) records++;
    await commit(async (tx: DatabaseAdapter) => {
      // Amazon may have been asked about it since it was read
      const current = (
        await tx.deliveries.listAmazonItemsOfEntities(target.workspace_id, [item.entity_id])
      ).find(one => one.target_id === target.id);
      if (current === undefined || current.status === 'deleted') return;
      const kept = contentIssues(current);
      const at = new Date();
      await tx.deliveries.saveAmazonItem({
        ...current,
        offer_hash: accepted ? offerHash : '',
        status: accepted ? (current.status === 'invalid' ? 'accepted' : current.status) : 'invalid',
        issues: [...kept, ...issues],
        // Issues of an accepted patch reject nothing until Amazon is asked, as in a full delivery
        rejection_ids: await replaceAmazonRejections(
          tx,
          target,
          current,
          accepted ? kept : [...kept, ...issues]
        ),
        sent_at: at
      });
      if (accepted) {
        // A record a release put there is still of that release
        const release = held.release_id ?? null;
        await tx.listings.record(target.workspace_id, target.id, [held], runId, release, at);
      }
    });
  }
  return { records, bytes };
};
