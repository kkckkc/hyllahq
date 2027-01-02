import { randomUUID } from 'node:crypto';
import { inCurrentNames } from '../deliveries/fieldRenames';
import type { PublicationOptions, ReleaseSelection } from '@hyllahq/api-types/releasesContract';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { found } from '../../utils/orpcHelpers';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { releaseProblem } from '../deliveries/deliveryFollows';
import { checkDelivery } from '../deliveries/deliveryValidation';
import type { ExportedEntity } from '../variants/flattenExport';
import { notifyApprovers } from './approvalNotifications';
import type { PlannedTarget, PublicationData } from './db/releasesDatabase';
import { describeTarget, targetVersion } from './publicationPlan';
import { mayApproveRelease } from './releaseAccess';
import { type PlannedPart, placeKey } from './releaseParts';
import { releaseState, sendingState } from './releaseState';
import {
  isSending,
  loadRelease,
  newPlan,
  type PlannedRelease,
  publicationTime,
  type ReleaseUpdate,
  saveRelease
} from './releaseStore';
import { operationRow, rollbackGenerationMatches } from './rollbackHistory';
import { isStale, TARGET_CHANGED } from './staleReleases';

export const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });
export const conflict = () =>
  new ORPCError('CONFLICT', { message: 'The release changed. Refresh and try again.' });

export const validateSchedule = ({ timing }: Pick<PublicationOptions, 'timing'>) => {
  if (timing.mode === 'scheduled' && Date.parse(timing.at) <= Date.now()) {
    throw badRequest('Choose a future publication time');
  }
};

/** A command says how the release changes, given what it is now. */
export type Command = (
  release: PlannedRelease,
  tx: DatabaseAdapter
) => ReleaseUpdate | Promise<ReleaseUpdate>;

/** Changes a release as a whole, unless somebody else changed it since the revision. */
export const changeRelease = (
  db: DatabaseAdapter,
  { workspace, id, revision }: { workspace: string; id: string; revision: number },
  command: Command
) =>
  db.core.transaction(async tx => {
    const loaded = found(await loadRelease(tx, workspace, id), 'Release plan not found');
    if (loaded.release.revision !== revision) throw conflict();
    if (!(await saveRelease(tx, loaded.release, await command(loaded, tx)))) throw conflict();
  });

const stateOf = ({ parts }: PlannedRelease) => releaseState(parts.map(({ plan }) => plan));

/** Who asks for a command. */
type By = { context: Pick<AuthenticatedEvent['context'], 'user'> };

const requireOwner = ({ release }: PlannedRelease, { context }: By) => {
  if (release.created_by !== context.user.id) throw new ORPCError('FORBIDDEN');
};

/** Checks it again with other options, and other products when a selection is given. */
export const checkRelease =
  (
    event: AuthenticatedEvent,
    {
      options,
      selection,
      plan
    }: {
      options: PublicationOptions;
      selection?: ReleaseSelection;
      /** The channels it covers from now on, and what each is sent */
      plan: (loaded: PlannedRelease, tx: DatabaseAdapter) => Promise<PlannedPart[]>;
    }
  ): Command =>
  async (loaded, tx) => {
    const { release, parts } = loaded;
    requireOwner(loaded, event);
    if (
      parts.some(({ row }) => row.captured_at !== null) ||
      !['checked', 'blocked', 'failed', 'waiting_reviews'].includes(stateOf(loaded))
    ) {
      throw conflict();
    }
    validateSchedule(options);
    if (selection !== undefined && selection.entity_type_id !== release.selection.entity_type_id) {
      throw badRequest('A release keeps its record type; make another one');
    }
    const known = new Map(parts.map(part => [placeKey(part.row), part]));
    const added: NonNullable<ReleaseUpdate['added']> = [];
    const updates: ReleaseUpdate['parts'] = [];
    for (const planned of await plan(loaded, tx)) {
      const part = known.get(placeKey(planned));
      known.delete(placeKey(planned));
      if (part !== undefined) {
        updates.push({
          id: part.row.id,
          update: {
            data: { ...part.plan, options: planned.options, state: 'checking', error: null }
          }
        });
        continue;
      }
      const id = randomUUID();
      added.push({ id, channel_code: planned.channel_code, locale: planned.locale });
      updates.push({
        id,
        update: { data: newPlan(planned.options, release.selection.entity_type_id) }
      });
    }
    return {
      due: new Date(),
      selection,
      parts: updates,
      added,
      removed: [...known.values()].map(({ row }) => row.id)
    };
  };

export const confirmRelease =
  (event: By): Command =>
  loaded => {
    requireOwner(loaded, event);
    if (stateOf(loaded) !== 'checked') throw conflict();
    const checked = loaded.parts.filter(({ plan }) => plan.state === 'checked');
    if (checked.some(({ plan }) => plan.error === TARGET_CHANGED)) {
      throw badRequest('Check the release again first');
    }
    const { timing } = checked[0]!.plan.options;
    if (
      timing.mode !== 'after_reviews' &&
      !checked.some(({ plan }) => plan.targets.some(target => target.records > 0))
    ) {
      throw badRequest('No products can be sent');
    }
    validateSchedule({ timing });
    const state = timing.mode === 'after_reviews' ? 'waiting_reviews' : 'confirming';
    return {
      due: new Date(),
      parts: checked.map(({ row, plan }) => ({
        id: row.id,
        update: { data: { ...plan, state } }
      }))
    };
  };

/** Signs off all of its channels at once. */
export const approveRelease =
  ({ context: { user } }: AuthenticatedEvent): Command =>
  async ({ release, parts }, tx) => {
    const waiting = parts.filter(({ plan }) => plan.state === 'waiting_approval');
    const role = waiting[0]?.plan.approval_role ?? null;
    if (role === null) throw conflict();
    if (
      user.id === release.created_by ||
      !(await mayApproveRelease(tx, release.workspace_id, user.id, role))
    ) {
      throw new ORPCError('FORBIDDEN', {
        message: 'A different member with the designated role must sign off'
      });
    }
    return {
      due: publicationTime(waiting[0]!.plan),
      parts: waiting.map(({ row, plan }) => ({
        id: row.id,
        update: {
          data: {
            ...plan,
            state: 'scheduled',
            approved_by: user.id,
            approved_name: user.display_name ?? user.username,
            approved_at: new Date().toISOString()
          }
        }
      }))
    };
  };

export const cancelRelease: Command = loaded => {
  const { parts } = loaded;
  const state = stateOf(loaded);
  if (isSending(parts)) {
    // What waits to be signed off once more is not sent again, and the rest stays as it was sent
    if (state !== 'waiting_approval') throw conflict();
    return {
      due: null,
      parts: parts
        .filter(({ plan }) => plan.state === 'waiting_approval')
        .map(({ row, plan }) => {
          const targets = plan.targets.map(target =>
            target.status === 'pending' ? { ...target, status: 'failed' as const } : target
          );
          return {
            id: row.id,
            update: { data: { ...plan, targets, state: sendingState(targets) } }
          };
        })
    };
  }
  if (['published', 'partial', 'cancelled'].includes(state)) throw conflict();
  return {
    due: null,
    parts: parts.map(({ row, plan }) => ({
      id: row.id,
      update: { data: { ...plan, state: 'cancelled' } }
    }))
  };
};

/** The runs of a release to a target so far, none of which is known to have reached it. */
const triedRuns = ({ tried_runs = [], run_id }: PlannedTarget) =>
  run_id === null ? tried_runs : [...tried_runs, run_id];

/** Why the target cannot be sent what the release froze for it; null when it can. */
const retryProblem = async (
  tx: DatabaseAdapter,
  { row, plan }: PlannedRelease['parts'][number],
  planned: PlannedTarget,
  target: DeliveryTargetDb | null
) => {
  const { name } = planned;
  if (planned.version === null) return `${name} was unavailable when the release was planned`;
  if (
    !target?.enabled ||
    target.locale !== row.locale ||
    target.format !== planned.format ||
    releaseProblem(target) !== null
  ) {
    return `${name} can no longer be sent this release`;
  }
  const generation = planned.rollback?.generation ?? null;
  if (
    (await isStale(tx, planned)) ||
    (generation !== null &&
      !rollbackGenerationMatches(
        await tx.releases.getRollbackState(target.id),
        target,
        generation,
        triedRuns(planned)
      ))
  ) {
    return `${name} was sent something else since`;
  }
  if (targetVersion(target) === planned.version || plan.options.action === 'remove') return null;
  const snapshot =
    planned.rollback === undefined
      ? await tx.releases.readSnapshot(target.workspace_id, row.channel_code, row.locale, row.id)
      : null;
  const ids = new Set(planned.entity_ids);
  const rows =
    planned.rollback?.operations.flatMap(operation => operationRow(operation) ?? []) ??
    (JSON.parse(snapshot ?? '[]') as ExportedEntity[]).filter(one => ids.has(one.entity_id));
  return checkDelivery(rows.map(inCurrentNames(target)), target).rejections.length > 0
    ? `The rules of ${name} now hold back products of the release`
    : null;
};

/**
 * Sends the targets that failed what was frozen for them. Where a target was edited since, the
 * release has to be signed off again, as it was approved for where it went before.
 */
export const retryRelease =
  (chosen: readonly string[] | undefined): Command =>
  async (loaded, tx) => {
    const { release, parts } = loaded;
    if (!['partial', 'failed'].includes(stateOf(loaded))) throw conflict();
    const wanted = new Set(chosen);
    const problems: string[] = [];
    const retried: { part: PlannedRelease['parts'][number]; data: PublicationData }[] = [];
    let unsigned = false;
    for (const part of parts) {
      const { row, plan } = part;
      if (row.captured_at === null) continue;
      const targets: PlannedTarget[] = [];
      for (const planned of plan.targets) {
        const failed =
          planned.status === 'failed' || (plan.state === 'failed' && planned.status === 'pending');
        if (!failed || (chosen !== undefined && !wanted.has(planned.id))) {
          targets.push(planned);
          continue;
        }
        wanted.delete(planned.id);
        const target = await tx.deliveries.getTarget(
          release.workspace_id,
          row.channel_code,
          planned.id,
          true
        );
        const problem = await retryProblem(tx, part, planned, target);
        if (problem !== null || target === null) {
          if (problem !== null) problems.push(problem);
          targets.push({ ...planned, status: 'failed' });
          continue;
        }
        const version = targetVersion(target);
        // Also when that sign-off was asked for before and cancelled
        if (
          plan.approval_role !== null &&
          (version !== planned.version || plan.approved_by === null)
        ) {
          unsigned = true;
        }
        targets.push({
          ...planned,
          name: target.name,
          destination: describeTarget(target),
          version,
          tried_runs: triedRuns(planned),
          run_id: null,
          status: 'pending'
        });
      }
      if (targets.some(target => target.status === 'pending')) {
        retried.push({ part, data: { ...plan, targets, error: null } });
      }
    }
    if (wanted.size > 0) throw badRequest('Only targets that failed can be sent the release again');
    if (retried.length === 0 || (chosen !== undefined && problems.length > 0)) {
      throw badRequest(problems[0] ?? 'No target can be sent the release again');
    }
    const updates = retried.map(({ part, data }) => ({
      id: part.row.id,
      update: {
        data: unsigned
          ? {
              ...data,
              state: 'waiting_approval' as const,
              approved_by: null,
              approved_name: null,
              approved_at: null
            }
          : { ...data, state: 'scheduled' as const }
      }
    }));
    if (unsigned) {
      await notifyApprovers(
        tx,
        {
          release,
          parts: updates.map(({ update }, index) => ({
            row: retried[index]!.part.row,
            plan: update.data
          }))
        },
        release.revision
      );
    }
    return { due: unsigned ? null : new Date(), parts: updates };
  };
