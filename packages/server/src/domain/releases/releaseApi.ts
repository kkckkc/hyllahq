import type {
  PublicationIssue,
  PublicationOptions,
  Release,
  ReleaseCounts,
  ReleaseCriteria
} from '@hyllahq/api-types/releasesContract';
import { inBothForms } from '@hyllahq/api-types/recordFilterConversion';
import type { WorkspaceRelease } from '@hyllahq/api-types/workspaceReleasesContract';
import type { DatabaseAdapter } from '../../db/database';
import { found } from '../../utils/orpcHelpers';
import { readTitles } from '../variants/variantTree';
import type { PublicationData, ReleaseDb, ReleaseSummary } from './db/releasesDatabase';
import { publicationOf } from './publicationPlan';
import { currentCriteria, followedView, ReleaseCriteriaError } from './releaseCriteria';
import { releaseState } from './releaseState';

const statusOf = (row: ReleaseSummary): Release['status'] => {
  const plan = publicationOf(row);
  if (plan?.state === 'cancelled') return 'cancelled';
  if (row.captured_at !== null) return 'ready';
  if (plan !== null)
    return plan.state === 'failed' || plan.state === 'blocked' ? 'failed' : 'queued';
  if (row.job_status === 'running') return 'capturing';
  if (row.job_status === 'queued' || row.job_status === 'cancelled') return row.job_status;
  return 'failed';
};

/** A channel release as it is returned. */
export const toApi = (row: ReleaseSummary): Release => {
  const status = statusOf(row);
  const plan = publicationOf(row);
  return {
    id: row.id,
    release: { id: row.release_id, number: row.release_number, parts: row.release_parts },
    channel: row.channel_code,
    name: row.name,
    locale: row.locale,
    status,
    created_by: row.created_by,
    created_at: row.created_at.toISOString(),
    captured_at: row.captured_at?.toISOString() ?? null,
    selected_products: row.selected_products,
    excluded_products: row.excluded_products,
    records: row.records,
    published_at: row.published_at?.toISOString() ?? null,
    ...(row.rollback_source_id !== null && plan?.rollback
      ? { rollback: { source_id: row.rollback_source_id, reason: plan.rollback.reason } }
      : {}),
    error: status === 'failed' ? (plan?.error ?? row.job_error ?? 'Release capture failed') : null,
    ...(plan === null
      ? {}
      : {
          publication: {
            state: plan.state,
            entity_type_id: plan.entity_type_id,
            revision: row.publication_revision,
            options: plan.options,
            targets: plan.targets.map(
              ({
                version: _version,
                entity_ids: _entities,
                rejections: _rejections,
                held_run: _run,
                tried_runs: _tried,
                rollback: _rollback,
                ...target
              }) => target
            ),
            approval_role: plan.approval_role,
            approval_label: plan.approval_label,
            approved_by: plan.approved_by,
            approved_name: plan.approved_name,
            approved_at: plan.approved_at,
            published_at: row.published_at?.toISOString() ?? null,
            previous_release_id: plan.previous_release_id,
            pending_reviews: plan.pending_reviews,
            counts: countsOf(plan),
            error: plan.error
          }
        })
  };
};

/** What a channel release was made from, with a page of the records when they were chosen one by one. */
export const criteriaOf = async (
  db: DatabaseAdapter,
  workspace: string,
  row: ReleaseSummary,
  { offset, limit }: { offset: number; limit: number }
): Promise<ReleaseCriteria> => {
  const channel = row.channel_code;
  const made = found(
    await db.releases.getCriteria(workspace, channel, row.id),
    'Release not found'
  );
  const { selection, resolved } = made;
  const { entity_type_id } = selection;
  if (selection.ids !== undefined) {
    const ids = selection.ids.slice(offset, offset + limit);
    return {
      kind: 'selection' as const,
      entity_type_id,
      total: selection.ids.length,
      ids,
      titles: Object.fromEntries(ids.length === 0 ? [] : await readTitles(db, workspace, ids))
    };
  }
  const asked = { ...made, workspace_id: workspace, locale: row.locale };
  const view = await followedView(db, asked);
  const at = found(await db.locales.getChannel(workspace, channel), 'Channel not found');
  // A release captured before criteria were kept used its filter as given
  const record_filter =
    resolved?.record_filter ??
    (row.captured_at !== null && selection.record_filter !== undefined
      ? selection.record_filter
      : await currentCriteria(db, asked, at)
          .then(current => current.record_filter)
          .catch(error => {
            if (error instanceof ReleaseCriteriaError) return selection.record_filter ?? null;
            throw error;
          }));
  const plan = publicationOf(row);
  return {
    kind: 'search' as const,
    entity_type_id,
    ...(record_filter === null ? { record_filter, filter: null } : inBothForms({ record_filter })),
    ready:
      plan !== null ||
      selection.ready ||
      (record_filter?.conditions.some(one => one.field === 'readiness') ?? false),
    view:
      selection.view_id === undefined
        ? null
        : { id: selection.view_id, name: resolved?.view_name ?? view?.name ?? null },
    frozen: row.captured_at !== null || plan?.state === 'waiting_reviews',
    counts:
      resolved === null
        ? null
        : {
            matched: resolved.matched,
            ineligible: resolved.ineligible,
            not_ready: resolved.not_ready
          }
  };
};

/** Whether the product is not one the channel offers, which is how its catalog is meant to work. */
export const isOutside = ({ reason }: PublicationIssue) =>
  reason.kind === 'outside_catalog' || reason.kind === 'outside_conditions';

/** Which list the issue is in: what holds its product back is kept apart from what else there is. */
export const issueKind = (issue: PublicationIssue): 'blocking' | 'outside' | 'other' => {
  if (isOutside(issue)) return 'outside';
  const { reason } = issue;
  const isBlocking =
    reason.kind === 'readiness' ? reason.issue.severity === 'blocking' : reason.kind !== 'excluded';
  return isBlocking ? 'blocking' : 'other';
};

/** Whether the issue holds back a product that the channel offers. */
export const isBlocking = (issue: PublicationIssue) => issueKind(issue) === 'blocking';

/** How far the products of a release come in one channel; null while that is not known. */
const countsOf = (plan: PublicationData): ReleaseCounts | null => {
  const { product_ids, targets, options, issues } = plan;
  if (plan.state === 'checking' || plan.rollback) return null;
  if (options.action === 'remove' || product_ids.length === 0) return null;
  const byProduct = Map.groupBy(issues, issue => issue.product_id);
  const counts = {
    selected: product_ids.length,
    in_assortment: 0,
    excluded: 0,
    blocked: 0,
    sendable: 0
  };
  for (const id of product_ids) {
    const own = byProduct.get(id) ?? [];
    if (own.some(isOutside)) continue;
    counts.in_assortment += 1;
    if (own.some(({ reason }) => reason.kind === 'excluded')) {
      counts.excluded += 1;
      continue;
    }
    const blocking = own.filter(isBlocking);
    if (blocking.length > 0) counts.blocked += 1;
    // What one target refuses can still be sent to the others
    const refusing = new Set(blocking.map(issue => issue.target_id));
    if (!refusing.has(null) && targets.some(target => !refusing.has(target.id))) {
      counts.sendable += 1;
    }
  }
  return counts;
};

/** A release with all its channels. */
export const toReleaseApi = (
  release: Omit<ReleaseDb, 'selection'>,
  rows: readonly ReleaseSummary[],
  {
    changed,
    creator,
    rolledBackBy
  }: {
    /** How many products it changes on some target */
    changed: number;
    creator: string | null;
    rolledBackBy: WorkspaceRelease['rolled_back_by'];
  }
): WorkspaceRelease => {
  const plans = rows.flatMap(row => {
    const plan = publicationOf(row);
    return plan === null ? [] : [plan];
  });
  const [first] = plans;
  const options: PublicationOptions | null =
    first === undefined
      ? null
      : { ...first.options, targets: plans.flatMap(plan => plan.options.targets) };
  // One that is sent again can wait for sign-off while the others keep theirs
  const signed =
    plans.find(plan => plan.state === 'waiting_approval') ??
    plans.find(plan => plan.approval_role !== null);
  const published = rows.flatMap(row => (row.published_at === null ? [] : [row.published_at]));
  const products = new Set(plans.flatMap(plan => plan.product_ids)).size;
  const undone = rows.find(row => row.rollback_release_id !== null);
  return {
    id: release.id,
    number: release.number,
    name: release.name,
    created_by: release.created_by,
    created_by_name: creator,
    created_at: release.created_at.toISOString(),
    revision: release.revision,
    state: first === undefined ? null : releaseState(plans),
    entity_type_id: first?.entity_type_id ?? null,
    options,
    products: products > 0 ? products : (rows[0]?.selected_products ?? null),
    blocked_products: new Set(
      plans.flatMap(plan => plan.issues.filter(isBlocking).map(issue => issue.product_id))
    ).size,
    changed_products: plans.some(plan => plan.compared) ? changed : null,
    approval_role: signed?.approval_role ?? null,
    approval_label: signed?.approval_label ?? null,
    approved_by: signed?.approved_by ?? null,
    approved_name: signed?.approved_name ?? null,
    approved_at: signed?.approved_at ?? null,
    published_at:
      published.length === 0
        ? null
        : new Date(Math.min(...published.map(date => date.getTime()))).toISOString(),
    rollback: rows.some(row => row.rollback_source_id !== null),
    rollback_of:
      undone === undefined
        ? null
        : {
            id: undone.rollback_release_id!,
            number: undone.rollback_release_number!,
            reason: publicationOf(undone)?.rollback?.reason ?? ''
          },
    rolled_back_by: rolledBackBy,
    channels: rows.map(toApi)
  };
};
