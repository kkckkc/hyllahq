import { isDeepStrictEqual } from 'node:util';
import type { DeliveryRejection } from '@hyllahq/api-types/deliveriesContract';
import type { DatabaseAdapter } from '../../db/database';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';

const MAX_MESSAGE = 1000;

export type ItemFindings = {
  entity_id: string;
  /** The delivery that sent the record last. */
  run_id: string;
  found: readonly { field: string; message: string }[];
};

/**
 * Brings what a receiver found wrong with records after it took them into the reports of the
 * deliveries that sent them last. What else a report holds, and what it says of records sent again
 * since, stays. Call it in a transaction.
 */
export const reportFindings = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  items: readonly ItemFindings[]
) => {
  for (const [runId, sent] of Map.groupBy(items, item => item.run_id)) {
    const run = await db.deliveries.getRun(target.id, runId);
    if (run === null) continue;
    const before = await db.deliveries.listRejections(runId, Number.MAX_SAFE_INTEGER, 0);
    const ids = new Set(sent.map(item => item.entity_id));
    const after = [
      ...before.filter(row => row.reason.code !== 'processing' || !ids.has(row.entity_id)),
      ...sent.flatMap(({ entity_id, found }) =>
        found.map(
          ({ field, message }): DeliveryRejection => ({
            entity_id,
            field,
            reason: { code: 'processing', message: message.slice(0, MAX_MESSAGE) }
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
