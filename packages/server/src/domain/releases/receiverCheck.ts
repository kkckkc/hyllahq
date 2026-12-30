import { heldInCurrentNames } from '../deliveries/fieldRenames';
import type { DatabaseAdapter } from '../../db/database';
import { createLogger } from '../../utils/logger';
import {
  amazonSchemas,
  buildAmazonListings,
  frozenParent,
  outdatedListings,
  takenSkus
} from '../deliveries/amazon/amazonDelivery';
import { cachedProductType, type SchemaNode } from '../deliveries/amazon/amazonSchema';
import { createSpApiClient } from '../deliveries/amazon/spApiClient';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { releaseProblem } from '../deliveries/deliveryFollows';
import { type DeliveryEnvironment, messageOf, secretOf } from '../deliveries/deliverySending';
import { checkDelivery } from '../deliveries/deliveryValidation';
import { rejectTakenOffers, takenOfferIds } from '../deliveries/merchant/merchantDelivery';
import type { ExportedEntity } from '../variants/flattenExport';
import { keepHeld, keptFields } from './keptFields';
import type { HeldRow } from './targetPlan';

const logger = createLogger('releases');

export type CheckEnvironment = Pick<DeliveryEnvironment, 'ai' | 'amazonApiUrl' | 'publicAppUrl'>;

/**
 * What the product types of each Amazon target take, by the id of the target; null when Amazon
 * could not be asked.
 */
export type ReleaseSchemas = ReadonlyMap<string, ReadonlyMap<string, SchemaNode> | null>;

/**
 * Reads what the product types of the Amazon targets take, from Amazon when it is not known or a
 * day old. Call it outside a transaction.
 */
export const loadReleaseSchemas = async (
  db: DatabaseAdapter,
  env: CheckEnvironment,
  workspace: string,
  places: readonly { channel: string; targets: readonly string[] }[],
  signal: AbortSignal
): Promise<ReleaseSchemas> => {
  const schemas = new Map<string, Map<string, SchemaNode> | null>();
  for (const { channel, targets } of places) {
    for (const id of targets) {
      const target = await db.deliveries.getTarget(workspace, channel, id);
      if (!target?.enabled || target.amazon === null || releaseProblem(target) !== null) continue;
      const known = new Map<string, SchemaNode>();
      schemas.set(id, known);
      try {
        const client = createSpApiClient({
          settings: target.amazon,
          secret: secretOf(target, env),
          apiUrl: env.amazonApiUrl,
          signal
        });
        const schemaOf = amazonSchemas(db, client, target);
        for (const { product_type } of target.amazon.product_types) {
          known.set(product_type, await schemaOf(product_type));
        }
      } catch (error) {
        signal.throwIfAborted();
        logger.warn(`Amazon could not be asked for product types: ${messageOf(error)}`);
        // An old one still tells most of what is missing
        for (const { product_type } of target.amazon.product_types) {
          const schema = await cachedProductType(db, target, product_type);
          if (schema === null) {
            schemas.set(id, null);
            break;
          }
          known.set(product_type, schema);
        }
      }
    }
  }
  return schemas;
};

/**
 * The rows as a target is sent them, and what its rules and its receiver would hold back. Null when
 * it is not known what the receiver takes.
 */
export const checkForReceiver = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  held: readonly HeldRow[],
  rows: readonly ExportedEntity[],
  schemas: ReleaseSchemas,
  publicAppUrl: string | undefined
) => {
  if (target.amazon === null) {
    const entities = [...rows];
    const { rejections } = checkDelivery(entities, target);
    const taken =
      target.format === 'google_merchant'
        ? rejectTakenOffers(target, entities, await takenOfferIds(db, target, entities))
        : [];
    return { rows: entities, rejections: [...rejections, ...taken], outdated: new Set<string>() };
  }
  const known = schemas.get(target.id);
  // The settings can have changed since the schemas were read
  if (!known || target.amazon.product_types.some(item => !known.has(item.product_type))) {
    return null;
  }
  const entities = keepUpdates(target, held, rows);
  const { listings, rejections } = await buildAmazonListings({
    target,
    entities,
    parentOf: frozenParent,
    schemaOf: async productType => known.get(productType)!,
    publicAppUrl,
    taken: await takenSkus(db, target, entities)
  });
  return { rows: entities, rejections, outdated: await outdatedListings(db, target, listings) };
};

/** The rows with the price and stock that updates have sent the target since they were frozen. */
export const keepUpdates = (
  target: DeliveryTargetDb,
  held: readonly HeldRow[],
  rows: readonly ExportedEntity[]
) =>
  rows.map(
    keepHeld(
      keptFields(target),
      new Map(heldInCurrentNames(target, held).map(listing => [listing.entity_id, listing]))
    )
  );
