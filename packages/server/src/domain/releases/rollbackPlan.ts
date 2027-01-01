import { isFeedFormat, supportsRollback } from '@hyllahq/api-types/deliveriesContract';
import type {
  RollbackBlocker,
  RollbackPreview,
  RollbackSelection
} from '@hyllahq/api-types/releasesContract';
import { heldInCurrentNames, inCurrentNames } from '../deliveries/fieldRenames';
import type { DatabaseAdapter } from '../../db/database';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { releaseProblem } from '../deliveries/deliveryFollows';
import { checkDelivery } from '../deliveries/deliveryValidation';
import { onlySent } from '../deliveries/linkValues';
import type { ListingDb } from '../listings/db/listingsDatabase';
import type { loadLineage } from '../listings/listingService';
import type { ExportedEntity } from '../variants/flattenExport';
import { readTitles } from '../variants/variantTree';
import type {
  PlannedOperation,
  PlannedTarget,
  RecordSequence,
  ReleaseReceipt,
  ReleaseSummary,
  RollbackTargetState
} from './db/releasesDatabase';
import { fingerprint } from './fingerprint';
import { keepHeld, keptFields } from './keptFields';
import { describeTarget, publicationOf, targetVersion } from './publicationPlan';
import { receiptEntity, rollbackDestination } from './rollbackHistory';
import { heldState } from './targetPlan';

export type RollbackRow = {
  target_id: string | null;
  product_id: string | null;
  operation: PlannedOperation | null;
  blocker: RollbackBlocker | null;
};

export const summarizeRollback = (
  targets: readonly PlannedTarget[],
  rows: readonly RollbackRow[]
): RollbackPreview['targets'] => {
  const byTarget = Map.groupBy(rows, row => row.target_id);
  return targets.map(target => {
    const changes = byTarget.get(target.id) ?? [];
    return {
      id: target.id,
      name: target.name,
      restores: changes.filter(row => row.operation?.operation === 'restore').length,
      unpublishes: changes.filter(row => row.operation?.operation === 'unpublish').length,
      blockers: changes.filter(row => row.blocker !== null).length,
      keeps: target.rollback?.keeps ?? []
    };
  });
};

/** What a page of the rows tells, and what counts for all of them. */
export const rollbackReport = async (
  db: DatabaseAdapter,
  workspace: string,
  rows: readonly RollbackRow[],
  digest: string,
  { offset, limit }: { offset: number; limit: number }
): Promise<Omit<RollbackPreview, 'targets'>> => {
  const page = rows.slice(offset, offset + limit);
  const products = [
    ...new Set(page.flatMap(row => (row.product_id === null ? [] : [row.product_id])))
  ];
  return {
    fingerprint: digest,
    total: rows.length,
    blockers: rows.filter(row => row.blocker !== null).length,
    rows: page.map(({ operation, ...row }) => {
      if (operation === null) return { ...row, operation };
      const { extras: _extras, ...shown } = operation;
      return { ...row, operation: shown };
    }),
    titles: Object.fromEntries(products.length ? await readTitles(db, workspace, products) : [])
  };
};

/** The targets that were sent a channel release. */
export const sentTargets = async (db: DatabaseAdapter, source: ReleaseSummary) =>
  new Set([
    ...(await db.releases.sentTargets(source.id)),
    ...(publicationOf(source)
      ?.targets.filter(target => target.status === 'succeeded')
      .map(target => target.id) ?? [])
  ]);

/** Without the fields that change by themselves while a rollback is looked at. */
const digestRow = ({ operation, ...row }: RollbackRow, kept: ReadonlySet<string>) => [
  row,
  operation === null
    ? null
    : {
        ...operation,
        values:
          operation.values === null
            ? null
            : Object.fromEntries(
                Object.entries(operation.values).filter(([field]) => !kept.has(field))
              )
      }
];

type Change = ReleaseReceipt['rows'][number] & {
  entity: string;
  run: string;
  destination: string;
  epoch: string;
};

/** Whether the target still holds what the release made of a record. */
const isCurrent = (
  target: DeliveryTargetDb,
  state: RollbackTargetState | null,
  held: ReadonlyMap<string, ListingDb>,
  { entity, run, before, after }: Change
) => {
  const known: { run_id: string; row: ExportedEntity | null } | undefined = isFeedFormat(
    target.format
  )
    ? held.get(entity)
    : state?.rows[entity];
  if (after !== null) return known?.run_id === run;
  // It is taken off by a delivery of its own, which may still be to come
  return known == null || known.row === null || fingerprint(known.row) === fingerprint(before);
};

/** What undoing one channel release does on each of the targets, and what cannot be undone. */
export const buildRollback = async (
  db: DatabaseAdapter,
  workspace: string,
  source: ReleaseSummary,
  selection: { target_ids: readonly string[] } & Pick<RollbackSelection, 'product_ids'>,
  lineage: Awaited<ReturnType<typeof loadLineage>>,
  lock = false
) => {
  const receipts = (await db.releases.listReceipts(source.id)).sort(
    (a, b) => a.finished_at.localeCompare(b.finished_at) || a.run_id.localeCompare(b.run_id)
  );
  const original = publicationOf(source);
  const sent = await sentTargets(db, source);
  const targetIds = [...new Set(selection.target_ids)].sort();
  const products = new Set(selection.product_ids);
  const seenProducts = new Set<string>();
  const targets: PlannedTarget[] = [];
  const rows: RollbackRow[] = [];
  // Per target, as targets can go back to different releases
  const restored: { entity_id: string; release_id: string | null }[] = [];
  const blocked = (
    target_id: string | null,
    product_id: string | null,
    blocker: RollbackBlocker
  ) => {
    rows.push({ target_id, product_id, operation: null, blocker });
  };
  if (targetIds.length === 0) blocked(null, null, 'history_unavailable');

  for (const id of targetIds) {
    const target = await db.deliveries.getTarget(workspace, source.channel_code, id, lock);
    const state = await db.releases.getRollbackState(id);
    const rowsForTarget = receipts.filter(item => item.target_id === id);
    const planned: PlannedTarget = {
      id,
      name: target?.name ?? original?.targets.find(item => item.id === id)?.name ?? id,
      destination: target === null ? '' : describeTarget(target),
      format: target?.format ?? 'json',
      records: 0,
      status: 'pending',
      run_id: null,
      complete: target === null ? null : isFeedFormat(target.format),
      first: null,
      unchanged: null,
      removed: null,
      held_after: null,
      problem: null,
      missing_sources: [],
      version: target === null ? null : targetVersion(target),
      entity_ids: [],
      rejections: []
    };
    targets.push(planned);
    if (target !== null && !supportsRollback(target.format)) {
      blocked(id, null, 'not_supported');
      continue;
    }
    if (
      !target?.enabled ||
      target.locale !== source.locale ||
      releaseProblem(target) !== null ||
      !sent.has(id)
    ) {
      blocked(id, null, 'target_unavailable');
      continue;
    }
    const feed = isFeedFormat(target.format);
    if (!feed && state === null) {
      blocked(id, null, 'not_tracked');
      continue;
    }
    if (
      rowsForTarget.length === 0 ||
      (!feed &&
        (state!.uncertain_run !== null || state!.destination !== rollbackDestination(target)))
    ) {
      blocked(id, null, 'history_unavailable');
      continue;
    }
    const holds = await heldState(db, target);
    if (feed) planned.held_run = holds.run;
    const held = new Map(holds.held.map(listing => [listing.entity_id, listing]));
    const keeps = keptFields(target);
    const current = inCurrentNames(target);
    const kept = keepHeld(
      keeps,
      new Map(heldInCurrentNames(target, holds.held).map(listing => [listing.entity_id, listing]))
    );
    const asKept = (row: ExportedEntity) => kept(current(row));
    const delivered = new Map(
      rowsForTarget.flatMap(({ run_id: run, destination, epoch, rows: changes }) =>
        changes.map((row): [string, Change] => {
          const entity = receiptEntity(row);
          return [entity, { ...row, entity, run, destination, epoch }];
        })
      )
    );
    const byProduct = Map.groupBy([...delivered.values()], row => row.product_id);
    const operations: PlannedOperation[] = [];
    for (const [product, changes] of byProduct) {
      if (product !== null) seenProducts.add(product);
      if (product !== null && products.size > 0 && !products.has(product)) continue;
      if (
        product === null ||
        changes.some(
          change =>
            change.before === undefined ||
            (!feed && (change.destination !== state!.destination || change.epoch !== state!.epoch))
        )
      ) {
        blocked(id, product, 'history_unavailable');
        continue;
      }
      if (!changes.every(change => isCurrent(target, state, held, change))) {
        blocked(id, product, 'newer_delivery');
        continue;
      }
      const shown = onlySent(target);
      const undone = changes
        .map(change => ({ ...change, before: change.before ? asKept(change.before) : null }))
        .filter(
          ({ before, after }) =>
            fingerprint(before && shown(before)) !==
            fingerprint(after === null ? null : shown(asKept(after)))
        );
      const restores = undone.flatMap(change => (change.before ? [change.before] : []));
      if (restores.some(row => lineage.isArchived(row.entity_id))) {
        blocked(id, product, 'archived');
        continue;
      }
      if (checkDelivery(restores, target).rejections.length > 0) {
        blocked(id, product, 'validation_failed');
        continue;
      }
      for (const { entity, before, before_release_id } of undone) {
        const operation: PlannedOperation =
          before === null
            ? {
                product_id: product,
                entity_id: entity,
                operation: 'unpublish',
                level: null,
                values: null
              }
            : restoreOf(product, before);
        operations.push(operation);
        if (before !== null) {
          restored.push({ entity_id: entity, release_id: before_release_id ?? null });
        }
        rows.push({ target_id: id, product_id: product, operation, blocker: null });
      }
    }
    planned.records = operations.length;
    planned.rollback = { generation: feed ? null : state!.generation, operations, keeps };
  }
  const keepsOf = new Map(targets.map(target => [target.id, new Set(target.rollback?.keeps)]));
  return {
    targets,
    rows,
    restored,
    seenProducts,
    digest: fingerprint([
      source.id,
      targets.map(({ rollback, ...target }) => [target, rollback?.generation]),
      rows.map(row => digestRow(row, keepsOf.get(row.target_id ?? '') ?? new Set()))
    ])
  };
};

const restoreOf = (
  product_id: string,
  { entity_id, level, values, ...extras }: ExportedEntity
): PlannedOperation => ({
  product_id,
  entity_id,
  operation: 'restore',
  level,
  values,
  extras
});

/**
 * The version history position of what a rollback restores, from the releases it was first sent
 * with. It is null when that release is not known or the targets go back to different ones.
 */
export const restoredVersions = async (
  db: DatabaseAdapter,
  restored: Awaited<ReturnType<typeof buildRollback>>['restored']
): Promise<RecordSequence[]> => {
  const known = new Map<string, Map<string, number | null>>();
  for (const id of new Set(restored.flatMap(item => item.release_id ?? []))) {
    const records = await db.releases.listRecords(id);
    known.set(id, new Map(records.map(record => [record.entity_id, record.sequence])));
  }
  const versions = new Map<string, number | null>();
  for (const { entity_id, release_id } of restored) {
    const sequence = known.get(release_id ?? '')?.get(entity_id) ?? null;
    const other = versions.get(entity_id);
    versions.set(entity_id, other === undefined || other === sequence ? sequence : null);
  }
  return [...versions].map(([entity_id, sequence]) => ({ entity_id, sequence }));
};
