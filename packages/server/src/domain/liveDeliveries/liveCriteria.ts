import {
  DELIVERY_CRITERIA_REASONS,
  type DeliveryReason
} from '@hyllahq/api-types/deliveriesContract';
import type { Access } from '@hyllahq/api-types/permissions';
import { MODEL_READS, withCachedReads } from '../../db/cachedReads';
import type { DatabaseAdapter } from '../../db/database';
import { exportTaxonomy } from '../categories/taxonomy/exportTaxonomy';
import { loadCompletenessContext } from '../completeness/completenessService';
import { MissingSourcesError } from '../deliveries/missingSources';
import { PermanentJobError } from '../jobs/jobRetry';
import type { ChannelDb } from '../locales/db/localesDatabase';
import { readinessOf } from '../readiness/readinessService';
import {
  type AskedCriteria,
  criteriaSearch,
  currentCriteria,
  ReleaseCriteriaError,
  searchCriteria
} from '../releases/releaseCriteria';
import { channelEntities, entitiesAtLevel } from '../variants/flattenExport';
import { publisherAccess } from '../workspacePublications/publicationAccess';
import type { LiveDeliveryDb } from './db/liveDeliveriesDatabase';

/** The owner of the live delivery can no longer search for what it sends. */
class LiveOwnerError extends PermanentJobError {
  constructor() {
    super('The owner of the live delivery may no longer publish');
  }
}

/** Why nothing could be sent, when the criteria or the sources of the target are what is wrong. */
export const reasonOf = (error: unknown): DeliveryReason | null => {
  if (error instanceof LiveOwnerError) return 'owner_access';
  if (error instanceof MissingSourcesError) return 'missing_sources';
  if (!(error instanceof ReleaseCriteriaError)) return null;
  return DELIVERY_CRITERIA_REASONS.find(reason => reason === error.code) ?? null;
};

/** The records the channel is sent of each product. The criteria never add to them. */
export const exportedOf = async (
  db: DatabaseAdapter,
  channel: ChannelDb,
  products: readonly string[]
) => {
  if (products.length === 0) return new Map<string, string[]>();
  const entities = await channelEntities(db, channel, undefined, products);
  const exported = new Map<string, string[]>();
  for (const { entity, rootId } of entitiesAtLevel(entities, channel.syndication_level ?? 0)) {
    exported.set(rootId, [...(exported.get(rootId) ?? []), entity.id]);
  }
  return exported;
};

/** The products of the channel that match the criteria of a live delivery now. */
export const liveMatches = async (
  database: DatabaseAdapter,
  { workspace_id, owner_id, selection }: LiveDeliveryDb,
  channel: ChannelDb,
  locale: string,
  signal: AbortSignal
) => {
  if (selection === null) throw new Error('The live delivery has no criteria');
  const db = withCachedReads(database, MODEL_READS);
  const access = await publisherAccess(db, workspace_id, owner_id);
  if (access === null) throw new LiveOwnerError();
  const asked = { workspace_id, created_by: owner_id, locale, selection };
  const { products, ready } = await searchCriteria(db, access, asked, channel);
  const exported = await exportedOf(db, channel, products);
  if (!ready) return [...exported.keys()];
  const context = await loadCompletenessContext(db, workspace_id);
  const taxonomy = exportTaxonomy(db, channel);
  const matches: string[] = [];
  for (const [product, records] of exported) {
    signal.throwIfAborted();
    const [readiness] = await readinessOf(db, workspace_id, product, access, {
      channel: channel.code,
      locale,
      exported: records,
      context,
      taxonomy
    });
    if (readiness?.status !== 'blocked') matches.push(product);
  }
  return matches;
};

/** How many products match, going by what is stored of readiness, which can be a little behind. */
export const countMatches = async (
  db: DatabaseAdapter,
  access: Access,
  asked: AskedCriteria,
  channel: ChannelDb
) => {
  const { record_filter } = await currentCriteria(db, asked, channel);
  const products = await db.entities.searchEntityIds(
    asked.workspace_id,
    await criteriaSearch(db, access, asked, record_filter)
  );
  return (await exportedOf(db, channel, products)).size;
};
