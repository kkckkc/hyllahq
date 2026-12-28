import { randomUUID } from 'node:crypto';
import type { RollbackSetup } from '@hyllahq/api-types/deliveriesContract';
import type { RollbackOperation } from '@hyllahq/api-types/releasesContract';
import type { DatabaseAdapter } from '../../db/database';
import type { DeliveryRunDb, DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { PermanentJobError } from '../jobs/jobRetry';
import type { ExportedEntity } from '../variants/flattenExport';
import type { ReleaseReceipt, RollbackTargetState } from './db/releasesDatabase';
import { fingerprint } from './fingerprint';
import { targetVersion } from './publicationPlan';

export const rollbackDestination = (target: DeliveryTargetDb) =>
  fingerprint([target.method, target.locale, target.config]);

const initialState = (target: DeliveryTargetDb, empty: boolean): RollbackTargetState => ({
  destination: rollbackDestination(target),
  generation: randomUUID(),
  epoch: randomUUID(),
  empty,
  uncertain_run: null,
  rows: {}
});

export const configureRollback = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  setup: RollbackSetup | undefined
) => {
  const prior = await db.releases.getRollbackState(target.id);
  if (setup === 'off') {
    await db.releases.setRollbackState(target.id, null);
  } else if (setup === 'empty' || (setup === 'track' && prior === null)) {
    await db.releases.setRollbackState(target.id, initialState(target, setup === 'empty'));
  } else if (prior !== null && prior.destination !== rollbackDestination(target)) {
    await db.releases.setRollbackState(target.id, initialState(target, false));
  }
};

export const rollbackGenerationMatches = (
  state: RollbackTargetState | null,
  target: DeliveryTargetDb,
  generation: string,
  run?: string
) =>
  state !== null &&
  state.destination === rollbackDestination(target) &&
  state.generation === generation &&
  (state.uncertain_run === null || state.uncertain_run === run);

export const markRollbackSend = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  run: string,
  expectedGeneration?: string
) => {
  const current = await db.deliveries.getTarget(
    target.workspace_id,
    target.channel_code,
    target.id,
    true
  );
  const state = await db.releases.getRollbackState(target.id);
  if (state === null && expectedGeneration === undefined) return;
  if (!current?.enabled || targetVersion(current) !== targetVersion(target)) {
    throw new PermanentJobError('The delivery target changed');
  }
  if (
    expectedGeneration !== undefined &&
    !rollbackGenerationMatches(state, target, expectedGeneration, run)
  ) {
    throw new PermanentJobError('The rollback delivery history changed');
  }
  const known =
    state?.destination === rollbackDestination(target) &&
    (state.uncertain_run === null || state.uncertain_run === run);
  await db.releases.setRollbackState(target.id, {
    ...(known ? state : initialState(target, false)),
    uncertain_run: run
  });
};

export const recordRollbackDelivery = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  run: DeliveryRunDb,
  delivered: readonly ExportedEntity[],
  operations:
    | readonly Pick<RollbackOperation, 'entity_id' | 'operation' | 'level' | 'values'>[]
    | undefined,
  finishedAt: Date
) => {
  const current = await db.deliveries.getTarget(
    target.workspace_id,
    target.channel_code,
    target.id,
    true
  );
  const stored = await db.releases.getRollbackState(target.id);
  if (stored === null || current === null || stored.destination !== rollbackDestination(target))
    return;
  const state =
    stored.uncertain_run === null || stored.uncertain_run === run.id
      ? stored
      : initialState(target, false);
  // A delivery of live data is not something to roll back to; a delisting is known exactly
  if (run.release_id === null && operations === undefined) {
    await db.releases.setRollbackState(target.id, initialState(target, false));
    return;
  }

  const rows = new Map(Object.entries(state.rows));
  if (operations === undefined) {
    if (run.release_id === null) return;
    const roots = await db.releases.getRoots(run.release_id);
    const olderRuns = new Set(
      (await db.releases.listReceipts(run.release_id)).map(receipt => receipt.run_id)
    );
    const changes: ReleaseReceipt['rows'] = [];
    for (const row of delivered) {
      const currentRow = rows.get(row.entity_id);
      const before = currentRow === undefined ? (state.empty ? null : undefined) : currentRow.row;
      // Preserve the receipt for an identical resend of this same release.
      if (
        before !== undefined &&
        fingerprint(row) === fingerprint(before) &&
        currentRow !== undefined &&
        olderRuns.has(currentRow.run_id)
      )
        continue;
      changes.push({
        product_id: roots[row.entity_id] ?? null,
        before,
        before_release_id: currentRow?.release_id ?? null,
        after: row
      });
      rows.set(row.entity_id, { run_id: run.id, release_id: run.release_id, row });
    }
    await db.releases.storeReceipt({
      run_id: run.id,
      target_id: target.id,
      release_id: run.release_id,
      finished_at: finishedAt.toISOString(),
      destination: state.destination,
      epoch: state.epoch,
      rows: changes
    });
  } else {
    for (const operation of operations) {
      rows.set(operation.entity_id, {
        run_id: run.id,
        release_id: run.release_id,
        row:
          operation.operation === 'unpublish'
            ? null
            : {
                entity_id: operation.entity_id,
                level: operation.level!,
                values: operation.values!
              }
      });
    }
  }
  await db.releases.setRollbackState(target.id, {
    ...state,
    generation: randomUUID(),
    uncertain_run: null,
    rows: Object.fromEntries(rows)
  });
};
