import { randomUUID } from 'node:crypto';
import type { RollbackPreview, RollbackSelection } from '@hyllahq/api-types/releasesContract';
import type { ReleaseRollback } from '@hyllahq/api-types/workspaceReleasesContract';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, tokenIdOf } from '../../middleware/auth';
import { found } from '../../utils/orpcHelpers';
import { loadLineage } from '../listings/listingService';
import { notifyApprovers } from './approvalNotifications';
import type { PublicationData, ReleaseSummary } from './db/releasesDatabase';
import { fingerprint } from './fingerprint';
import { policyApplies, publicationOf } from './publicationPlan';
import { badRequest, conflict } from './releaseCommands';
import { isUnderway, releaseState } from './releaseState';
import { loadRelease, saveRelease } from './releaseStore';
import {
  buildRollback,
  restoredVersions,
  type RollbackRow,
  rollbackReport,
  sentTargets,
  summarizeRollback
} from './rollbackPlan';

type Page = { offset: number; limit: number };

/** The channel releases of a published release that can be undone. */
const requirePublished = (rows: readonly ReleaseSummary[]) => {
  const plans = rows.flatMap(row => publicationOf(row) ?? []);
  const published = rows.filter(row => {
    const plan = publicationOf(row);
    return (
      row.published_at !== null &&
      (plan === null || plan.state === 'published' || plan.state === 'partial')
    );
  });
  if (
    published.length === 0 ||
    rows.some(row => row.rollback_source_id !== null) ||
    plans.some(plan => plan.options.action === 'remove') ||
    (plans.length > 0 && isUnderway(releaseState(plans)))
  ) {
    throw badRequest('Choose a published release');
  }
  return published;
};

/** What undoing the channel releases does, on all of their targets together. */
const planRollback = async (
  db: DatabaseAdapter,
  workspace: string,
  rows: readonly ReleaseSummary[],
  selection: RollbackSelection,
  lock = false
) => {
  const sources = requirePublished(rows);
  const lineage = await loadLineage(db, workspace);
  const asked = new Set(selection.target_ids);
  const sent = new Map<string, Set<string>>();
  for (const source of sources) sent.set(source.id, await sentTargets(db, source));
  // One that none of them was sent to is told of with the first
  const unknown = [...asked].filter(id => ![...sent.values()].some(ids => ids.has(id)));
  const parts: (Awaited<ReturnType<typeof buildRollback>> & { source: ReleaseSummary })[] = [];
  for (const [index, source] of sources.entries()) {
    const own = [...sent.get(source.id)!].filter(id => asked.size === 0 || asked.has(id));
    const target_ids = index === 0 ? [...own, ...unknown] : own;
    if (target_ids.length === 0 && asked.size > 0) continue;
    const built = await buildRollback(
      db,
      workspace,
      source,
      { target_ids, product_ids: selection.product_ids },
      lineage,
      lock
    );
    parts.push({ source, ...built });
  }
  const products = [...new Set(selection.product_ids)].sort();
  const missing: RollbackRow[] = products
    .filter(product => !parts.some(part => part.seenProducts.has(product)))
    .map(product_id => ({
      target_id: null,
      product_id,
      operation: null,
      blocker: 'unknown_product'
    }));
  const all = [...parts.flatMap(part => part.rows), ...missing];
  // A product that goes back on several channels counts once
  const changed = [
    ...new Set(all.flatMap(({ operation }) => (operation === null ? [] : [operation.product_id])))
  ];
  const policy = await db.releases.getPolicy(workspace);
  const role = policy !== null && policyApplies(policy, changed.length) ? policy.role_id : null;
  const label =
    role === null ? null : ((await db.workspaces.getRole(workspace, role))?.label ?? null);
  return {
    parts,
    rows: all,
    products: changed,
    approval: { approval_role: role, approval_label: label },
    digest: fingerprint([products, parts.map(part => part.digest), policy])
  };
};

type RollbackPlan = Awaited<ReturnType<typeof planRollback>>;

/** What a rollback of the channel releases would do. Saves nothing. */
export const previewRollback = async (
  db: DatabaseAdapter,
  workspace: string,
  rows: readonly ReleaseSummary[],
  selection: RollbackSelection,
  page: Page
): Promise<ReleaseRollback> => {
  const plan = await planRollback(db, workspace, rows, selection);
  const { approval_role: role, approval_label: label } = plan.approval;
  return {
    ...(await rollbackReport(db, workspace, plan.rows, plan.digest, page)),
    approval: role === null ? null : { label: label ?? role },
    channels: plan.parts.map(({ source, targets, rows: own }) => ({
      channel: source.channel_code,
      locale: source.locale,
      targets: summarizeRollback(targets, own)
    }))
  };
};

/** What the rollback with these channel releases does, as it was made. */
export const describeRollback = async (
  db: DatabaseAdapter,
  workspace: string,
  rows: readonly ReleaseSummary[],
  page: Page
): Promise<ReleaseRollback> => {
  const parts = rows.flatMap(row => {
    const plan = publicationOf(row);
    return plan?.rollback === undefined ? [] : [{ row, plan }];
  });
  const [first] = parts;
  if (first === undefined) throw new ORPCError('NOT_FOUND', { message: 'Rollback not found' });
  const channels = parts.map(({ row, plan }) => ({
    row,
    targets: plan.targets,
    rows: plan.targets.flatMap(target =>
      (target.rollback?.operations ?? []).map(
        (operation): RollbackRow => ({
          target_id: target.id,
          product_id: operation.product_id,
          operation,
          blocker: null
        })
      )
    )
  }));
  const { approval_role: role, approval_label: label, fingerprint: digest } = first.plan;
  return {
    ...(await rollbackReport(
      db,
      workspace,
      channels.flatMap(channel => channel.rows),
      digest ?? '',
      page
    )),
    approval: role === null ? null : { label: label ?? role },
    channels: channels.map(({ row, targets, rows: own }) => ({
      channel: row.channel_code,
      locale: row.locale,
      targets: summarizeRollback(targets, own)
    }))
  };
};

/** The rollback of one channel release, without what only several can have. */
export const ofOneChannel = ({
  channels,
  approval: _approval,
  ...report
}: ReleaseRollback): RollbackPreview => ({
  ...report,
  targets: channels.flatMap(channel => channel.targets)
});

const planOf = (
  part: RollbackPlan['parts'][number],
  { approval, digest }: Pick<RollbackPlan, 'approval' | 'digest'>,
  entity_type_id: string,
  reason: string
): PublicationData => {
  const targets = part.targets.filter(target => target.records > 0);
  return {
    options: {
      timing: { mode: 'now' },
      targets: targets.map(target => target.id),
      exclusions: [],
      action: 'send',
      send: 'everything',
      first_release: 'selection'
    },
    entity_type_id,
    state: approval.approval_role === null ? 'scheduled' : 'waiting_approval',
    targets,
    issues: [],
    fingerprint: digest,
    product_ids: productsOf(part),
    ...approval,
    approved_by: null,
    approved_name: null,
    approved_at: null,
    previous_release_id: part.source.id,
    pending_reviews: 0,
    error: null,
    rollback: { reason }
  };
};

const productsOf = ({ rows }: Pick<RollbackPlan['parts'][number], 'rows'>) => [
  ...new Set(rows.flatMap(({ operation }) => (operation === null ? [] : [operation.product_id])))
];

/**
 * Makes one release that undoes the channel releases, without what is blocked. Returns its id, which
 * is that of the one made before when the request was. To be used in a transaction.
 */
export const createRollback = async (
  tx: DatabaseAdapter,
  event: AuthenticatedEvent,
  workspace: string,
  rows: readonly ReleaseSummary[],
  input: {
    selection: RollbackSelection;
    fingerprint: string;
    request_key: string;
    reason: string;
  }
) => {
  const { selection, reason } = input;
  const user = event.context.user.id;
  requirePublished(rows);
  const source = rows[0]!;
  const request = {
    source_id: source.id,
    user_id: user,
    request_key: input.request_key,
    release_id: randomUUID(),
    fingerprint: fingerprint([input.fingerprint, selection, reason])
  };
  if (!(await tx.releases.reserveRollback(request))) {
    const prior = found(
      await tx.releases.getRollbackRequest(request),
      'Rollback request not found'
    );
    if (prior.fingerprint !== request.fingerprint) throw conflict();
    const made = await tx.releases.getRequest(workspace, prior.release_id);
    return found(made, 'Release not found').release_id;
  }
  const plan = await planRollback(tx, workspace, rows, selection, true);
  if (plan.digest !== input.fingerprint) throw conflict();
  const parts = plan.parts
    .filter(part => part.targets.some(target => target.records > 0))
    .map((part, index) => ({ ...part, id: index === 0 ? request.release_id : randomUUID() }));
  if (parts.length === 0) throw badRequest('Nothing of this can be rolled back');
  const type = found(
    await tx.releases.getEntityType(workspace, source.id),
    'Release selection not found'
  );
  const now = new Date();
  const id = randomUUID();
  await tx.releases.createRelease({
    id,
    workspace_id: workspace,
    name: source.name,
    created_by: user,
    token_id: tokenIdOf(event),
    created_at: now,
    selection: { entity_type_id: type, ids: plan.products }
  });
  const updates = [];
  for (const part of parts) {
    const data = planOf(part, plan, type, reason);
    updates.push({
      id: part.id,
      update: {
        data,
        capture: {
          captured_at: now,
          selected_products: data.product_ids.length,
          excluded_products: 0,
          records: data.targets.reduce((total, target) => total + target.records, 0),
          snapshot: null,
          versions: await restoredVersions(tx, part.restored)
        }
      }
    });
  }
  await saveRelease(
    tx,
    { id, workspace_id: workspace, revision: 0 },
    {
      due: plan.approval.approval_role === null ? now : null,
      added: parts.map(part => ({
        id: part.id,
        channel_code: part.source.channel_code,
        locale: part.source.locale,
        rollback_source_id: part.source.id
      })),
      parts: updates
    }
  );
  const made = found(await loadRelease(tx, workspace, id), 'Release not found');
  await notifyApprovers(tx, made, made.release.revision);
  return id;
};
