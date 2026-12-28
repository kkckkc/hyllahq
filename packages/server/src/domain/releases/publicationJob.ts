import { randomUUID } from 'node:crypto';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import { MODEL_READS, withCachedReads } from '../../db/cachedReads';
import type { DatabaseAdapter } from '../../db/database';
import { deliveryJobType } from '../deliveries/deliveryJob';
import { newDeliveryRun } from '../deliveries/newDeliveryRun';
import { enqueueJob } from '../jobs/enqueueJob';
import type { JobDefinition } from '../jobs/jobDefinition';
import { CancelledJobError, PermanentJobError } from '../jobs/jobRetry';
import type { SystemSchedule } from '../jobs/scheduling';
import { notifyApprovers } from './approvalNotifications';
import type { PublicationData, PublicationUpdate } from './db/releasesDatabase';
import { buildPublication, policyApplies, targetVersion } from './publicationPlan';
import { type CheckEnvironment, loadReleaseSchemas } from './receiverCheck';
import { captureAccess, mayApproveRelease } from './releaseAccess';
import { ReleaseCriteriaError } from './releaseCriteria';
import { isUnderway, releaseState, sendingState } from './releaseState';
import {
  isSending,
  loadRelease,
  type PartUpdate,
  type PlannedRelease,
  publicationJob,
  publicationTime,
  queuePublication,
  type ReleasePart,
  type ReleaseUpdate,
  requestOf,
  saveRelease
} from './releaseStore';
import { rollbackGenerationMatches } from './rollbackHistory';
import { notifyRollback } from './rollbackNotifications';
import { checkAgain, isStale, notifyRecheck } from './staleReleases';

type Payload = z.infer<typeof publicationJob.payloadSchema>;

const sweepType = 'release.publication-sweep';
export const publicationSchedule: SystemSchedule = {
  name: sweepType,
  jobType: sweepType,
  recurrence: { type: 'interval', minutes: 1 },
  runOnCreate: true
};

const later = () => new Date(Date.now() + 30_000);

class PublicationChanged extends Error {}

/** A change of a release, and the target that something else was sent to, when that is why. */
type Step = ReleaseUpdate & { stale?: string };

const save = async (tx: DatabaseAdapter, loaded: PlannedRelease, step: Step) => {
  const { release } = loaded;
  if (!(await saveRelease(tx, release, step))) throw new PublicationChanged();
  const parts = loaded.parts.map((part): ReleasePart => {
    const change = step.parts.find(({ id }) => id === part.row.id);
    if (change === undefined) return part;
    const { data } = change.update;
    return { row: part.row, plan: data };
  });
  await notifyRollback(tx, { release, parts }, release.revision);
  await notifyApprovers(tx, { release, parts }, release.revision);
  if (step.stale !== undefined) await notifyRecheck(tx, loaded, step.stale);
};

type Built = Awaited<ReturnType<typeof buildPublication>>;

const isPreparing = ({ state }: PublicationData) =>
  state === 'checking' || state === 'confirming' || state === 'waiting_reviews';

/** The part as planned again. */
const planOf = (plan: PublicationData, built: Built & { capture: object }): PublicationData => ({
  ...plan,
  targets: built.targets,
  issues: built.issues,
  fingerprint: built.fingerprint,
  product_ids: built.products,
  fill_ids: built.fill,
  pending_reviews: built.pending,
  compared: true,
  error: null
});

/** Checks or freezes the channels of a release, all from what the database holds at one moment. */
const prepare = async (
  db: DatabaseAdapter,
  env: CheckEnvironment,
  { release, parts }: PlannedRelease,
  signal: AbortSignal
): Promise<Step> => {
  const preparing = parts.filter(({ plan }) => isPreparing(plan));
  // Amazon cannot be asked while the database is read from one moment
  const schemas = await loadReleaseSchemas(
    db,
    env,
    release.workspace_id,
    preparing
      .filter(({ plan }) => plan.options.action === 'send')
      .map(({ row, plan }) => ({ channel: row.channel_code, targets: plan.options.targets })),
    signal
  );
  const { built, approval } = await db.core.readSnapshot(async tx => {
    const reads = withCachedReads(tx, MODEL_READS);
    const at = new Date();
    const built = new Map<string, Built | ReleaseCriteriaError>();
    const sent = new Set<string>();
    for (const { row, plan } of preparing) {
      const result = await buildPublication(reads, requestOf(release, row), plan, at, signal, {
        schemas,
        publicAppUrl: env.publicAppUrl
      }).catch((error: unknown) => {
        // Whoever made the release can mend the view or the records, and check again
        if (error instanceof ReleaseCriteriaError) return error;
        throw error;
      });
      built.set(row.id, result);
      if (result instanceof ReleaseCriteriaError) continue;
      // Nothing is frozen until the reviews of every channel are finished
      if (result.capture === undefined) break;
      for (const product of result.sent) sent.add(product);
    }
    const policy = await reads.releases.getPolicy(release.workspace_id);
    // A product that goes to several channels counts once
    const role = policy !== null && policyApplies(policy, sent.size) ? policy.role_id : null;
    const label =
      role === null
        ? null
        : ((await reads.workspaces.getRole(release.workspace_id, role))?.label ?? null);
    return { built, approval: { approval_role: role, approval_label: label } };
  });

  const waits = [...built.values()].some(
    result => !(result instanceof ReleaseCriteriaError) && result.capture === undefined
  );
  if (waits) {
    return {
      due: later(),
      parts: preparing.map(({ row, plan }) => {
        const result = built.get(row.id);
        const pending_reviews =
          result === undefined || result instanceof ReleaseCriteriaError
            ? plan.pending_reviews
            : result.pending;
        return { id: row.id, update: { data: { ...plan, pending_reviews } } };
      })
    };
  }

  const failed: PartUpdate[] = [];
  const ready: { part: ReleasePart; result: Built & { capture: NonNullable<Built['capture']> } }[] =
    [];
  for (const part of preparing) {
    const result = built.get(part.row.id)!;
    if (result instanceof ReleaseCriteriaError) {
      failed.push({
        id: part.row.id,
        update: { data: { ...part.plan, state: 'failed', error: result.code }, changes: [] }
      });
    } else if (result.capture !== undefined) ready.push({ part, result });
  }

  const confirmed = preparing.some(({ plan }) => plan.state !== 'checking');
  const changed =
    // What was reviewed for one of the channels is no longer there
    (confirmed && failed.length > 0) ||
    ready.some(({ part: { plan }, result }) =>
      plan.state === 'waiting_reviews'
        ? plan.targets.some(
            target => target.version !== result.targets.find(item => item.id === target.id)?.version
          )
        : plan.state === 'confirming' && result.fingerprint !== plan.fingerprint
    );
  if (!confirmed || changed) {
    return {
      due: null,
      parts: [
        ...failed,
        ...ready.map(({ part: { row, plan }, result }) => ({
          id: row.id,
          update: {
            data: {
              ...planOf(plan, result),
              state: 'checked' as const,
              error: changed ? 'stale_precheck' : null
            },
            criteria: result.criteria,
            changes: result.changes
          }
        }))
      ]
    };
  }

  const waiting = approval.approval_role !== null;
  const updates = ready.map(({ part: { row, plan }, result }): PartUpdate => {
    const { criteria, changes } = result;
    if (!result.targets.some(target => target.status === 'pending')) {
      return {
        id: row.id,
        update: { data: { ...planOf(plan, result), state: 'blocked' }, criteria, changes }
      };
    }
    return {
      id: row.id,
      update: {
        data: {
          ...planOf(plan, result),
          ...approval,
          previous_release_id: result.previous_release_id,
          state: waiting ? 'waiting_approval' : 'scheduled'
        },
        capture: result.capture,
        criteria,
        changes
      }
    };
  });
  const goesOn = updates.some(({ update }) => update.data.state === 'scheduled');
  return { due: goesOn ? publicationTime(preparing[0]!.plan) : null, parts: updates };
};

/** Starts the deliveries of a release that can start, and takes in how the others went. */
const advanceDelivery = async (tx: DatabaseAdapter, loaded: PlannedRelease): Promise<Step> => {
  const { release } = loaded;
  const { workspace_id: workspace } = release;
  const now = new Date();
  const parts = loaded.parts
    .filter(({ plan }) => plan.state === 'scheduled' || plan.state === 'publishing')
    .map(({ row, plan }) => ({
      row,
      plan,
      targets: plan.targets.map(target => ({ ...target }))
    }));
  // Before their targets are locked, as what resumes a channel does. The parts are by channel
  const paused = new Set<string>();
  for (const code of new Set(parts.map(({ row }) => row.channel_code))) {
    if (await tx.locales.isChannelPaused(workspace, code)) paused.add(code);
  }
  const { timing } = parts[0]!.plan.options;
  if (timing.mode === 'scheduled' && Date.parse(timing.at) > now.getTime()) {
    return { due: new Date(timing.at), parts: [] };
  }
  const planned = parts.flatMap(part => part.targets);
  for (const target of planned) {
    if (target.status !== 'queued') continue;
    const run = await tx.deliveries.getRun(target.id, target.run_id!);
    if (run?.reason !== 'paused') continue;
    // The channel was paused before it was sent, so that its turn is still to come. An attempt
    // before that can have reached the target, with the same as it is sent then
    target.tried_runs = [...(target.tried_runs ?? []), run.id];
    target.status = 'pending';
    target.run_id = null;
  }
  let mayStart = parts.some(
    ({ row, targets }) =>
      !paused.has(row.channel_code) && targets.some(target => target.status === 'pending')
  );
  const failPending = () => {
    for (const target of planned) if (target.status === 'pending') target.status = 'failed';
    mayStart = false;
  };
  const isStarted = () => planned.some(target => target.run_id !== null);
  const started = isStarted();
  if (mayStart) {
    try {
      await captureAccess(tx, requestOf(release, parts[0]!.row), now);
    } catch (error) {
      if (!(error instanceof PermanentJobError)) throw error;
      failPending();
    }
  }
  const signedOff = async ({ approval_role, approved_by }: PublicationData) =>
    approval_role === null ||
    (approved_by !== null && (await mayApproveRelease(tx, workspace, approved_by, approval_role)));
  for (const { plan, targets } of parts) {
    if (!mayStart || !targets.some(target => target.status === 'pending')) continue;
    if (await signedOff(plan)) continue;
    if (started) {
      failPending();
      break;
    }
    return {
      due: null,
      parts: parts.map(part => ({
        id: part.row.id,
        update: {
          data: {
            ...part.plan,
            state: 'waiting_approval',
            approved_by: null,
            approved_name: null,
            approved_at: null
          }
        }
      }))
    };
  }
  if (mayStart && !started) {
    for (const { row, plan, targets } of parts) {
      // A target that a rollback can no longer undo does not hold up the others
      if (plan.rollback !== undefined) continue;
      for (const target of targets) {
        if (target.status === 'failed') continue;
        await tx.deliveries.getTarget(workspace, row.channel_code, target.id, true);
        if (await isStale(tx, target)) return { ...checkAgain(loaded.parts), stale: target.id };
      }
    }
  }

  for (const { row, targets } of parts) {
    for (const planned of targets) {
      if (planned.status === 'queued') {
        const run = await tx.deliveries.getRun(planned.id, planned.run_id!);
        const job = run?.job_run_id ? await tx.jobs.getRun(run.job_run_id) : null;
        if (run?.status === 'succeeded') planned.status = 'succeeded';
        else if (
          !run ||
          run.status === 'failed' ||
          !job ||
          job.status === 'failed' ||
          job.status === 'cancelled'
        )
          planned.status = 'failed';
      }
      if (!mayStart || paused.has(row.channel_code) || planned.status !== 'pending') continue;
      const target = await tx.deliveries.getTarget(workspace, row.channel_code, planned.id, true);
      if (!target || targetVersion(target) !== planned.version) {
        planned.status = 'failed';
        continue;
      }
      if (await tx.deliveries.hasActiveRun(target.id)) continue;
      // The others are sent already, so this one alone is left out
      if (await isStale(tx, planned)) {
        planned.status = 'failed';
        continue;
      }
      if (
        planned.rollback?.generation != null &&
        !rollbackGenerationMatches(
          await tx.releases.getRollbackState(target.id),
          target,
          planned.rollback.generation,
          planned.tried_runs
        )
      ) {
        planned.status = 'failed';
        continue;
      }
      const runId = randomUUID();
      const job = await enqueueJob(
        tx,
        deliveryJobType,
        { target_id: target.id, release_id: row.id },
        {
          workspaceId: workspace,
          createdBy: release.created_by,
          // With the revision, as one that failed can be sent again
          dedupeKey: `release:${row.id}:${target.id}:${release.revision}`
        }
      );
      const run = newDeliveryRun({
        id: runId,
        target_id: target.id,
        release_id: row.id,
        job_run_id: job.id,
        trigger_kind: 'schedule',
        created_at: now
      });
      await tx.deliveries.createRun(run);
      planned.run_id = runId;
      planned.status = 'queued';
    }
  }

  const underway = isStarted();
  const updates = parts.map(({ row, plan, targets }) => {
    // One that only waits for its channel can still be cancelled
    const waits =
      !underway &&
      paused.has(row.channel_code) &&
      targets.some(target => target.status === 'pending');
    const state = waits ? ('scheduled' as const) : sendingState(targets);
    return { id: row.id, update: { data: { ...plan, state, targets } } };
  });
  // What waits for its channel goes on when that is resumed
  const goesOn = parts.some(({ row, targets }) =>
    targets.some(
      ({ status }) => status === 'queued' || (status === 'pending' && !paused.has(row.channel_code))
    )
  );
  return { due: goesOn ? new Date(Date.now() + 2_000) : null, parts: updates };
};

export const createPublicationJob = (
  db: DatabaseAdapter,
  env: CheckEnvironment
): JobDefinition<Payload> => ({
  ...publicationJob,
  handler: async context => {
    const { workspaceId: workspace, payload, signal } = context;
    if (workspace === null) throw new PermanentJobError('The release has no workspace');
    const loaded = await loadRelease(db, workspace, payload.id);
    if (loaded === null || loaded.release.revision !== payload.revision) return;
    const state = releaseState(loaded.parts.map(({ plan }) => plan));
    const ensureActive = async (tx: DatabaseAdapter) => {
      if ((await tx.jobs.getRunForUpdate(context.runId))?.cancel_requested_at != null) {
        throw new CancelledJobError();
      }
      signal.throwIfAborted();
    };
    const { id } = loaded.release;
    try {
      if (state === 'checking' || state === 'confirming' || state === 'waiting_reviews') {
        const step = await prepare(db, env, loaded, signal);
        await context.commitChunk(async tx => {
          await ensureActive(tx);
          await captureAccess(tx, requestOf(loaded.release, loaded.parts[0]!.row), new Date());
          await save(tx, loaded, step);
          return { checkpoint: id, done: 1 };
        });
      } else if (state === 'scheduled' || state === 'publishing') {
        await context.commitChunk(async tx => {
          await ensureActive(tx);
          await save(tx, loaded, await advanceDelivery(tx, loaded));
          return { checkpoint: id, done: 1 };
        });
      }
    } catch (error) {
      if (error instanceof PublicationChanged) return;
      if (error instanceof ORPCError) throw new PermanentJobError(error.message);
      throw error;
    }
  },
  onFailed: async run => {
    const parsed = publicationJob.payloadSchema.safeParse(run.payload);
    if (!parsed.success || run.workspace_id === null) return;
    const loaded = await loadRelease(db, run.workspace_id, parsed.data.id);
    if (loaded === null || loaded.release.revision !== parsed.data.revision) return;
    const stopped = loaded.parts.filter(({ plan }) => isUnderway(plan.state));
    const failed = (data: PublicationData): PublicationUpdate => ({
      data: { ...data, state: 'failed', error: 'Release preparation or delivery failed' }
    });
    await db.core.transaction(async tx => {
      const updated = await saveRelease(tx, loaded.release, {
        due: null,
        parts: stopped.map(({ row, plan }) => ({ id: row.id, update: failed(plan) }))
      });
      if (!updated) return;
      const parts = loaded.parts.map(({ row, plan }) => ({
        row,
        plan: isUnderway(plan.state) ? failed(plan).data : plan
      }));
      await notifyRollback(tx, { release: loaded.release, parts }, loaded.release.revision);
    });
  }
});

export const createPublicationSweep = (
  db: DatabaseAdapter
): JobDefinition<Record<string, never>> => ({
  type: sweepType,
  payloadSchema: z.object({}),
  handler: async ({ signal }) => {
    const now = new Date();
    for (const due of await db.releases.dueReleases(now, 50)) {
      signal.throwIfAborted();
      const loaded = await loadRelease(db, due.workspace_id, due.id);
      if (loaded === null) {
        // Its channels were deleted, so there is nothing to go on with
        const left = await db.releases.getRelease(due.workspace_id, due.id);
        if (left) {
          await db.releases.updateRelease(due.workspace_id, due.id, left.revision, { due: null });
        }
        continue;
      }
      const { release, parts } = loaded;
      const run = await queuePublication(
        db,
        due.workspace_id,
        { id: due.id, revision: release.revision },
        now
      );
      if (run.status !== 'cancelled') continue;
      const cancelled = isSending(parts) ? [] : parts.filter(({ plan }) => isUnderway(plan.state));
      await db.core.transaction(tx =>
        saveRelease(tx, release, {
          due: isSending(parts) ? now : null,
          parts: cancelled.map(({ row, plan }) => ({
            id: row.id,
            update: { data: { ...plan, state: 'cancelled' } }
          }))
        })
      );
    }
  }
});
