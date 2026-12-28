import { randomUUID } from 'node:crypto';
import { isFeedFormat, type RollbackSetup } from '@hyllahq/api-types/deliveriesContract';
import type { DatabaseAdapter } from '../../db/database';
import type { DeliveryRunDb, DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import type { ListingDb } from '../listings/db/listingsDatabase';
import { PermanentJobError } from '../jobs/jobRetry';
import type { ExportedEntity } from '../variants/flattenExport';
import type { PlannedOperation, ReleaseReceipt, RollbackTargetState } from './db/releasesDatabase';
import { fingerprint } from './fingerprint';
import { targetVersion } from './publicationPlan';
import { heldState } from './targetPlan';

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
  /** Those of the same rollback, which may have sent it before they failed */
  runs: readonly string[] = []
) =>
  state !== null &&
  state.destination === rollbackDestination(target) &&
  state.generation === generation &&
  (state.uncertain_run === null || runs.includes(state.uncertain_run));

/** The row a target holds once the operation is done; null when it no longer holds the record. */
export const operationRow = ({
  entity_id,
  operation,
  level,
  values,
  extras
}: Omit<PlannedOperation, 'product_id'>): ExportedEntity | null =>
  operation === 'unpublish' ? null : { ...extras, entity_id, level: level!, values: values! };

export const markRollbackSend = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  run: string,
  {
    generation,
    tried = []
  }: {
    /** That a rollback was planned for */
    generation?: string | null;
    /** The runs that failed to send the same */
    tried?: readonly string[];
  } = {}
) => {
  const runs = [run, ...tried];
  const current = await db.deliveries.getTarget(
    target.workspace_id,
    target.channel_code,
    target.id,
    true
  );
  const state = await db.releases.getRollbackState(target.id);
  if (state === null && generation == null) return;
  if (!current?.enabled || targetVersion(current) !== targetVersion(target)) {
    throw new PermanentJobError('The delivery target changed');
  }
  if (generation != null && !rollbackGenerationMatches(state, target, generation, runs)) {
    throw new PermanentJobError('The rollback delivery history changed');
  }
  const known =
    state?.destination === rollbackDestination(target) &&
    (state.uncertain_run === null || runs.includes(state.uncertain_run));
  await db.releases.setRollbackState(target.id, {
    ...(known ? state : initialState(target, false)),
    uncertain_run: run
  });
};

/** The record a receipt is about. */
export const receiptEntity = ({ entity_id, after }: ReleaseReceipt['rows'][number]) =>
  (after?.entity_id ?? entity_id)!;

/**
 * Keeps what a release changed in a feed. What the feed held is known from its listings, so there is
 * no other state to keep of it. To be called before the listings are changed.
 */
const recordFeedRelease = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  run: DeliveryRunDb,
  releaseId: string,
  delivered: readonly ExportedEntity[],
  removed: readonly string[],
  finishedAt: Date
) => {
  const roots = await db.releases.getRoots(releaseId);
  const held = new Map((await heldState(db, target)).held.map(row => [row.entity_id, row]));
  const keyOf = (runId: string, entityId: string) => JSON.stringify([runId, entityId]);
  const earlier = new Map(
    (await db.releases.listReceipts(releaseId))
      .filter(receipt => receipt.target_id === target.id)
      .flatMap(receipt =>
        receipt.rows.map(row => [keyOf(receipt.run_id, receiptEntity(row)), row] as const)
      )
  );
  /** What it held before the release, also when it was sent the release once already. */
  const beforeOf = (listing: ListingDb | undefined) => {
    if (listing === undefined) return { before: null, before_release_id: null };
    const known = earlier.get(keyOf(listing.run_id, listing.entity_id));
    return known === undefined
      ? { before: listing.row, before_release_id: listing.release_id }
      : { before: known.before, before_release_id: known.before_release_id };
  };
  await db.releases.storeReceipt({
    run_id: run.id,
    target_id: target.id,
    release_id: releaseId,
    finished_at: finishedAt.toISOString(),
    destination: rollbackDestination(target),
    epoch: '',
    rows: [
      ...delivered.map(row => ({
        product_id: roots[row.entity_id] ?? null,
        entity_id: row.entity_id,
        ...beforeOf(held.get(row.entity_id)),
        after: row
      })),
      // Those that were archived are not among what it holds, and do not come back
      ...removed.flatMap(entity_id => {
        const listing = held.get(entity_id);
        return listing === undefined
          ? []
          : [{ product_id: listing.root_id, entity_id, ...beforeOf(listing), after: null }];
      })
    ]
  });
};

export const recordRollbackDelivery = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  run: DeliveryRunDb,
  delivered: readonly ExportedEntity[],
  operations: readonly Omit<PlannedOperation, 'product_id'>[] | undefined,
  /** What a release takes off besides what it sends */
  removed: readonly string[],
  finishedAt: Date
) => {
  if (isFeedFormat(target.format)) {
    if (run.release_id === null || operations !== undefined) return;
    await recordFeedRelease(db, target, run, run.release_id, delivered, removed, finishedAt);
    return;
  }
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
        entity_id: row.entity_id,
        before,
        before_release_id: currentRow?.release_id ?? null,
        after: row
      });
      rows.set(row.entity_id, { run_id: run.id, release_id: run.release_id, row });
    }
    if (removed.length > 0) {
      // They are taken off by the delisting that follows, which also changes the state
      const listed = new Map(
        (await db.listings.listed(target.id)).map(row => [row.entity_id, row])
      );
      for (const entity_id of removed) {
        const known = rows.get(entity_id);
        if (known?.row === null || (known === undefined && state.empty)) continue;
        changes.push({
          product_id: listed.get(entity_id)?.root_id ?? null,
          entity_id,
          before: known?.row,
          before_release_id: known?.release_id ?? null,
          after: null
        });
      }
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
        row: operationRow(operation)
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
