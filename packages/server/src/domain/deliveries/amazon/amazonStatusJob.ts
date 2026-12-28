import { AMAZON_STATUS_JOB_TYPE } from '@hyllahq/api-types/amazon';
import type { ListingStatus } from '@hyllahq/api-types/signalsContract';
import { z } from 'zod';
import type { AiConfig } from '../../../config';
import type { DatabaseAdapter } from '../../../db/database';
import { decryptSecret } from '../../ai/aiEncryption';
import type { JobDefinition } from '../../jobs/jobDefinition';
import { PermanentJobError } from '../../jobs/jobRetry';
import { evaluateSignalAlerts } from '../../signals/signalAlerts';
import type { AmazonItemDb, DeliveryTargetDb } from '../db/deliveriesDatabase';
import { DeliveryError } from '../deliveryErrors';
import { reportFindings } from '../deliveryReports';
import { amazonFieldOf } from './amazonItem';
import { replaceAmazonRejections } from './amazonRejections';
import { createSpApiClient, type ListingState } from './spApiClient';

/** The listings asked about in one run; those not asked for longest come first. */
const MAX_ITEMS = 200;

type Environment = { ai: Pick<AiConfig, 'encryption'>; amazonApiUrl?: string | undefined };

const payloadSchema = z.object({ target_id: z.string() });

const listingStatusOf = (state: ListingState | null): ListingStatus => {
  if (state === null) return 'missing';
  if (state.buyable) return 'live';
  return state.issues.some(issue => issue.severity === 'ERROR') ? 'suppressed' : 'inactive';
};

/** Stores what Amazon says about a listing. */
const applyState = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  item: AmazonItemDb,
  state: ListingState | null
) => {
  const now = new Date();
  if (state === null) {
    await db.deliveries.saveAmazonItem({ ...item, checked_at: now });
  } else {
    const errors = state.issues.some(issue => issue.severity === 'ERROR');
    await db.deliveries.saveAmazonItem({
      ...item,
      asin: state.asin ?? item.asin,
      status: errors ? 'issues' : state.buyable || state.discoverable ? 'live' : 'accepted',
      issues: state.issues,
      rejection_ids: await replaceAmazonRejections(db, target, item, state.issues),
      checked_at: now
    });
  }
  if ((await db.entities.getEntity(target.workspace_id, item.entity_id)) === null) return;
  const signal = {
    workspace_id: target.workspace_id,
    entity_id: item.entity_id,
    channel_code: target.channel_code,
    locale: target.locale,
    kind: 'listing_status' as const,
    date: now.toISOString().slice(0, 10),
    value_number: null,
    value_text: listingStatusOf(state),
    received_at: now
  };
  await db.signals.upsertSignals([signal]);
  await evaluateSignalAlerts(db, target.workspace_id, target.channel_code, [signal], now);
};

export const createAmazonStatusJob = (
  db: DatabaseAdapter,
  env: Environment
): JobDefinition<z.infer<typeof payloadSchema>> => ({
  type: AMAZON_STATUS_JOB_TYPE,
  payloadSchema,
  handler: async context => {
    const target = await db.deliveries.getTargetById(context.payload.target_id);
    if (target?.format !== 'amazon_listings' || target.amazon === null) {
      return { skipped: 'The target lists nothing on Amazon' };
    }
    const items = (await db.deliveries.listAmazonItems(target.id))
      .filter(item => item.status !== 'deleted' && item.status !== 'invalid')
      .toSorted((a, b) => (a.checked_at?.getTime() ?? 0) - (b.checked_at?.getTime() ?? 0))
      .slice(0, MAX_ITEMS);
    if (items.length === 0) return { checked: 0 };
    if (target.secret_encrypted === null || !env.ai.encryption) {
      throw new PermanentJobError('The stored credential cannot be read');
    }
    try {
      const client = createSpApiClient({
        settings: target.amazon,
        secret: decryptSecret(target.secret_encrypted, env.ai.encryption),
        apiUrl: env.amazonApiUrl,
        signal: context.signal
      });
      for (const item of items) {
        const state = await client.getListing(item.sku);
        await context.commitChunk(async tx => {
          // A delivery may have sent it since it was read
          const current = (await tx.deliveries.listAmazonItems(target.id)).find(
            one => one.entity_id === item.entity_id
          );
          if (current?.sent_at.getTime() === item.sent_at.getTime()) {
            await applyState(tx, target, current, state);
          }
          return { checkpoint: null, done: 0 };
        });
      }
    } catch (error) {
      if (error instanceof DeliveryError && error.permanent) {
        throw new PermanentJobError(error.message);
      }
      throw error;
    }
    await context.commitChunk(async tx => {
      await reportFindings(
        tx,
        target,
        (await tx.deliveries.listAmazonItems(target.id)).flatMap(
          ({ entity_id, run_id, status, product_type, issues }) => {
            // What was refused at once is in the report already
            if (run_id === null || status === 'deleted' || status === 'invalid') return [];
            const fieldOf = amazonFieldOf(target, product_type);
            const found = issues
              .filter(issue => issue.severity === 'ERROR')
              .map(({ attributes: [attribute], message }) => ({
                field: attribute === undefined ? 'listing' : fieldOf(attribute),
                message
              }));
            return [{ entity_id, run_id, found }];
          }
        )
      );
      return { checkpoint: null, done: 0 };
    });
    return { checked: items.length };
  }
});
