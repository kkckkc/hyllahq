import type {
  RollbackBlocker,
  RollbackPreview,
  RollbackSelection
} from '@hyllahq/api-types/releasesContract';
import type { DatabaseAdapter } from '../../db/database';
import { readTitles } from '../variants/variantTree';
import { releaseProblem } from '../deliveries/deliveryFollows';
import { checkDelivery } from '../deliveries/deliveryValidation';
import { loadLineage } from '../listings/listingService';
import type { PlannedTarget, RecordSequence, ReleaseSummary } from './db/releasesDatabase';
import { fingerprint } from './fingerprint';
import { describeTarget, publicationOf, targetVersion } from './publicationPlan';
import { rollbackDestination } from './rollbackHistory';

type PreviewRow = RollbackPreview['rows'][number];

export const summarizeRollback = (targets: PlannedTarget[], rows: PreviewRow[]) =>
  targets.map(target => {
    const changes = rows.filter(row => row.target_id === target.id);
    return {
      id: target.id,
      name: target.name,
      restores: changes.filter(row => row.operation?.operation === 'restore').length,
      unpublishes: changes.filter(row => row.operation?.operation === 'unpublish').length,
      blockers: changes.filter(row => row.blocker !== null).length
    };
  });

export const rollbackReport = async (
  db: DatabaseAdapter,
  workspace: string,
  targets: PlannedTarget[],
  rows: PreviewRow[],
  digest: string,
  offset: number,
  limit: number
): Promise<RollbackPreview> => {
  const page = rows.slice(offset, offset + limit);
  const products = [
    ...new Set(page.flatMap(row => (row.product_id === null ? [] : [row.product_id])))
  ];
  return {
    fingerprint: digest,
    total: rows.length,
    blockers: rows.filter(row => row.blocker !== null).length,
    targets: summarizeRollback(targets, rows),
    rows: page,
    titles: Object.fromEntries(products.length ? await readTitles(db, workspace, products) : [])
  };
};

export const buildRollback = async (
  db: DatabaseAdapter,
  workspace: string,
  source: ReleaseSummary,
  selection: RollbackSelection,
  lock = false
) => {
  const receipts = (await db.releases.listReceipts(source.id)).sort(
    (a, b) => a.finished_at.localeCompare(b.finished_at) || a.run_id.localeCompare(b.run_id)
  );
  const original = publicationOf(source);
  const sent = new Set([
    ...(await db.releases.sentTargets(source.id)),
    ...(original?.targets
      .filter(target => target.status === 'succeeded')
      .map(target => target.id) ?? [])
  ]);
  const targetIds = [...new Set(selection.target_ids ?? sent)].sort();
  const products = new Set(selection.product_ids);
  const seenProducts = new Set<string>();
  const targets: PlannedTarget[] = [];
  const rows: PreviewRow[] = [];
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
  const lineage = await loadLineage(db, workspace);

  for (const id of targetIds) {
    const target = await db.deliveries.getTarget(workspace, source.channel_code, id, lock);
    const state = await db.releases.getRollbackState(id);
    const eligible =
      target?.enabled &&
      target.locale === source.locale &&
      releaseProblem(target) === null &&
      sent.has(id);
    const rowsForTarget = receipts.filter(item => item.target_id === id);
    const planned: PlannedTarget = {
      id,
      name: target?.name ?? original?.targets.find(item => item.id === id)?.name ?? id,
      destination: target === null ? '' : describeTarget(target),
      format: target?.format ?? 'json',
      records: 0,
      status: 'pending',
      run_id: null,
      complete: false,
      first: null,
      unchanged: null,
      removed: null,
      held_after: null,
      version: target === null ? null : targetVersion(target),
      entity_ids: [],
      rejections: []
    };
    targets.push(planned);
    if (!eligible) {
      blocked(id, null, 'target_unavailable');
      continue;
    }
    if (
      !state ||
      state.uncertain_run !== null ||
      state.destination !== rollbackDestination(target) ||
      rowsForTarget.length === 0
    ) {
      blocked(id, null, 'history_unavailable');
      continue;
    }
    const delivered = new Map(
      rowsForTarget.flatMap(receipt =>
        receipt.rows.map(
          row =>
            [
              row.after.entity_id,
              {
                ...row,
                run: receipt.run_id,
                destination: receipt.destination,
                epoch: receipt.epoch
              }
            ] as const
        )
      )
    );
    const byProduct = Map.groupBy([...delivered.values()], row => row.product_id);
    const operations: NonNullable<PlannedTarget['rollback']>['operations'] = [];
    for (const [product, changes] of byProduct) {
      if (product !== null) seenProducts.add(product);
      if (product !== null && products.size > 0 && !products.has(product)) continue;
      if (
        product === null ||
        changes.some(
          change =>
            change.before === undefined ||
            change.destination !== state.destination ||
            change.epoch !== state.epoch
        )
      ) {
        blocked(id, product, 'history_unavailable');
        continue;
      }
      if (changes.some(change => state.rows[change.after.entity_id]?.run_id !== change.run)) {
        blocked(id, product, 'newer_delivery');
        continue;
      }
      const restores = changes.flatMap(change => (change.before ? [change.before] : []));
      if (restores.some(row => lineage.isArchived(row.entity_id))) {
        blocked(id, product, 'archived');
        continue;
      }
      if (checkDelivery(restores, target).rejections.length > 0) {
        blocked(id, product, 'validation_failed');
        continue;
      }
      for (const change of changes) {
        if (fingerprint(change.before) === fingerprint(change.after)) continue;
        const operation = {
          product_id: product,
          entity_id: change.after.entity_id,
          operation: change.before === null ? ('unpublish' as const) : ('restore' as const),
          level: change.before?.level ?? null,
          values: change.before?.values ?? null
        };
        operations.push(operation);
        if (change.before != null) {
          restored.push({
            entity_id: change.after.entity_id,
            release_id: change.before_release_id ?? null
          });
        }
        rows.push({ target_id: id, product_id: product, operation, blocker: null });
      }
    }
    planned.records = operations.length;
    planned.rollback = { generation: state.generation, operations };
  }
  for (const product of [...products].sort()) {
    if (!seenProducts.has(product)) blocked(null, product, 'unknown_product');
  }
  const policy = await db.releases.getPolicy(workspace);
  return {
    targets,
    rows,
    restored,
    policy,
    digest: fingerprint([source.id, [...products].sort(), targets, rows, policy])
  };
};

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
