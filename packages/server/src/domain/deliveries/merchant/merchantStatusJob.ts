import { isDeepStrictEqual } from 'node:util';
import type { DeliveryRejection } from '@hyllahq/api-types/deliveriesContract';
import {
  MERCHANT_STATUS_JOB_TYPE,
  type MerchantItemIssue,
  type MerchantItemStatusCode
} from '@hyllahq/api-types/googleMerchant';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../../db/database';
import type { JobDefinition } from '../../jobs/jobDefinition';
import { PermanentJobError } from '../../jobs/jobRetry';
import type { DeliveryTargetDb, MerchantItemDb } from '../db/deliveriesDatabase';
import { DeliveryError } from '../deliveryErrors';
import { type DeliveryEnvironment, secretOf } from '../deliverySending';
import { replaceItemRejections } from '../itemRejections';
import { createMerchantClient, type MerchantProductState } from './merchantApiClient';
import { feedNameOf } from './merchantProduct';

const MAX_MESSAGE = 1000;

const payloadSchema = z.object({ target_id: z.string() });

/** What Google names a product by; it trims the offer id and collapses the spaces in it. */
const productKey = (language: string, label: string, offerId: string) =>
  [language, label, offerId.trim().replace(/\s+/g, ' ')].join('~');

const keyOf = (item: MerchantItemDb) =>
  productKey(item.content_language, item.feed_label, item.offer_id);

/** The issues in a set order, each once with all the countries it applies in. */
export const mergeMerchantIssues = (issues: readonly MerchantItemIssue[]): MerchantItemIssue[] => {
  const merged = new Map<string, MerchantItemIssue>();
  for (const issue of issues) {
    const attribute = issue.attribute === null ? null : feedNameOf(issue.attribute);
    const message = issue.message.slice(0, MAX_MESSAGE);
    const key = JSON.stringify([issue.severity, issue.code, attribute, message]);
    const countries = [...(merged.get(key)?.countries ?? []), ...issue.countries];
    merged.set(key, {
      ...issue,
      attribute,
      message,
      countries: [...new Set(countries)].toSorted()
    });
  }
  return [...merged].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, issue]) => issue);
};

const disapprovals = (issues: readonly MerchantItemIssue[]) =>
  issues.filter(issue => issue.severity === 'DISAPPROVED');

const statusOf = (
  state: MerchantProductState,
  issues: readonly MerchantItemIssue[]
): MerchantItemStatusCode => {
  if (state.disapproved || disapprovals(issues).length > 0) return 'issues';
  return state.approved ? 'accepted' : 'sent';
};

/** The channel field behind an attribute of the feed, by which its problems are shown. */
const channelFieldOf = (target: DeliveryTargetDb, attribute: string) => {
  const column = target.output_template?.find(item => item.name === attribute);
  return column?.source.type === 'field' ? column.source.field : attribute;
};

/** Stores what Google says of the products, and rejects the records for what it disapproves. */
const applyStates = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  states: readonly { item: MerchantItemDb; state: MerchantProductState }[]
) => {
  const current = new Map(
    (
      await db.deliveries.listMerchantItemsOfEntities(
        target.workspace_id,
        states.map(({ item }) => item.entity_id)
      )
    )
      .filter(item => item.target_id === target.id && item.status !== 'deleted')
      .map(item => [item.entity_id, item])
  );
  const checked = states.flatMap(({ item: read, state }) => {
    const item = current.get(read.entity_id);
    // A delivery may have sent it since it was read
    if (item?.sent_at.getTime() !== read.sent_at.getTime()) return [];
    const issues = mergeMerchantIssues(state.issues);
    return [{ item, state, issues, changed: !isDeepStrictEqual(issues, item.issues) }];
  });
  // What is as before is left alone, so that a rejection someone dismissed does not come back
  const rejected = await replaceItemRejections(
    db,
    target,
    checked
      .filter(({ changed }) => changed)
      .map(({ item, issues }) => ({
        entity_id: item.entity_id,
        rejection_ids: item.rejection_ids,
        found: disapprovals(issues).map(({ attribute, code, message }) => ({
          field: attribute === null ? null : channelFieldOf(target, attribute),
          code,
          reason: `${attribute === null ? '' : `${attribute}: `}${message}`
        }))
      }))
  );
  const now = new Date();
  for (const { item, state, issues, changed } of checked) {
    await db.deliveries.saveMerchantItem({
      ...item,
      status: statusOf(state, issues),
      issues,
      rejection_ids: changed ? (rejected.get(item.entity_id) ?? []) : item.rejection_ids,
      checked_at: now
    });
  }
};

/**
 * Brings what Google disapproves into the reports of the deliveries that sent the products last.
 * What else a report holds, and what it says of products sent again since, stays.
 */
const updateReports = async (db: DatabaseAdapter, target: DeliveryTargetDb) => {
  const items = (await db.deliveries.listMerchantItems(target.id)).filter(
    item => item.status !== 'deleted'
  );
  for (const [runId, sent] of Map.groupBy(items, item => item.run_id)) {
    const run = await db.deliveries.getRun(target.id, runId);
    if (run === null) continue;
    const before = await db.deliveries.listRejections(runId, Number.MAX_SAFE_INTEGER, 0);
    const ids = new Set(sent.map(item => item.entity_id));
    const after = [
      ...before.filter(row => row.reason.code !== 'processing' || !ids.has(row.entity_id)),
      ...sent.flatMap(item =>
        disapprovals(item.issues).map(
          ({ attribute, message }): DeliveryRejection => ({
            entity_id: item.entity_id,
            field: attribute ?? 'product',
            reason: { code: 'processing', message }
          })
        )
      )
    ];
    const sorted = (rows: readonly DeliveryRejection[]) =>
      rows
        .map(({ entity_id, field, reason }) =>
          JSON.stringify([entity_id, field, reason.code, 'message' in reason && reason.message])
        )
        .toSorted();
    if (isDeepStrictEqual(sorted(before), sorted(after))) continue;
    await db.deliveries.replaceRejections(runId, after);
    await db.deliveries.updateRun({
      ...run,
      rejected_records: new Set(after.map(row => row.entity_id)).size,
      // The report is for those who can see all that the target could be sent
      validation_reach: run.validation_reach ?? target.reach
    });
  }
};

/** Asks Google how the products a target has delivered stand, now that it has processed them. */
export const createMerchantStatusJob = (
  db: DatabaseAdapter,
  env: Pick<DeliveryEnvironment, 'ai' | 'merchantApiUrl'>
): JobDefinition<z.infer<typeof payloadSchema>> => ({
  type: MERCHANT_STATUS_JOB_TYPE,
  payloadSchema,
  handler: async context => {
    const target = await db.deliveries.getTargetById(context.payload.target_id);
    if (target?.format !== 'google_merchant' || target.merchant === null) {
      return { skipped: 'The target puts nothing in Merchant Center' };
    }
    const items = new Map(
      (await db.deliveries.listMerchantItems(target.id))
        .filter(item => item.status !== 'deleted')
        .map(item => [keyOf(item), item])
    );
    if (items.size === 0) return { checked: 0 };
    let checked = 0;
    try {
      const client = createMerchantClient({
        settings: target.merchant,
        secret: secretOf(target, env),
        apiUrl: env.merchantApiUrl,
        signal: context.signal
      });
      let pageToken: string | undefined;
      do {
        const page = await client.listProducts(pageToken);
        const states = page.products.flatMap(state => {
          const key = productKey(state.contentLanguage, state.feedLabel, state.offerId);
          const item = state.local ? undefined : items.get(key);
          return item === undefined ? [] : [{ item, state }];
        });
        // Also when it holds none of the target's products, to keep the lease
        await context.commitChunk(async tx => {
          if (states.length > 0) await applyStates(tx, target, states);
          return { checkpoint: null, done: 0 };
        });
        checked += states.length;
        pageToken = page.next;
      } while (pageToken !== undefined);
    } catch (error) {
      if (error instanceof DeliveryError && error.permanent) {
        throw new PermanentJobError(error.message);
      }
      throw error;
    }
    await context.commitChunk(async tx => {
      await updateReports(tx, target);
      return { checkpoint: null, done: 0 };
    });
    return { checked };
  }
});
