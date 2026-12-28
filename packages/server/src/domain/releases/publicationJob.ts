import { randomUUID } from 'node:crypto';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { deliveryJobType } from '../deliveries/deliveryJob';
import { newDeliveryRun } from '../deliveries/newDeliveryRun';
import { enqueueJob } from '../jobs/enqueueJob';
import type { JobDefinition } from '../jobs/jobDefinition';
import { CancelledJobError, PermanentJobError } from '../jobs/jobRetry';
import type { SystemSchedule } from '../jobs/scheduling';
import type {
  PublicationData,
  PublicationUpdate,
  ReleaseRequest,
  ReleaseSummary
} from './db/releasesDatabase';
import { captureAccess, mayApproveRelease } from './releaseAccess';
import { ReleaseCriteriaError } from './releaseCriteria';
import { rollbackGenerationMatches } from './rollbackHistory';
import { notifyApprovers } from './approvalNotifications';
import { notifyRollback } from './rollbackNotifications';
import { checkAgain, isStale, notifyRecheck, TARGET_CHANGED } from './staleReleases';
import { buildPublication, publicationOf, targetVersion } from './publicationPlan';

const publicationJob = {
  type: 'release.publication',
  payloadSchema: z.object({ channel: z.string(), id: z.string(), revision: z.number().int() })
};
type Payload = z.infer<typeof publicationJob.payloadSchema>;

const sweepType = 'release.publication-sweep';
export const publicationSchedule: SystemSchedule = {
  name: sweepType,
  jobType: sweepType,
  recurrence: { type: 'interval', minutes: 1 },
  runOnCreate: true
};

export const queuePublication = (
  db: DatabaseAdapter,
  workspace: string,
  payload: Payload,
  at: Date
) =>
  enqueueJob(db, publicationJob, payload, {
    workspaceId: workspace,
    plannedAt: at,
    dedupeKey: `${payload.id}:${payload.revision}`
  });

const later = () => new Date(Date.now() + 30_000);

export const publicationTime = (data: PublicationData) =>
  data.options.timing.mode === 'scheduled'
    ? new Date(Math.max(Date.now(), Date.parse(data.options.timing.at)))
    : new Date();

const save = async (
  db: DatabaseAdapter,
  workspace: string,
  row: ReleaseSummary,
  update: PublicationUpdate & { stale?: string }
) => {
  if (!(await db.releases.updatePublication(workspace, row.id, row.publication_revision, update))) {
    throw new PublicationChanged();
  }
  const state = update.data.state;
  if (
    update.data.rollback &&
    (state === 'published' || state === 'partial' || state === 'failed')
  ) {
    await notifyRollback(db, workspace, row, state);
  }
  if (state === 'waiting_approval') {
    await notifyApprovers(db, workspace, row, update.data);
  }
  if (state === 'checked' && update.data.error === TARGET_CHANGED) {
    const stale = update.data.targets.find(target => target.id === update.stale);
    await notifyRecheck(db, workspace, row, stale?.name ?? '');
  }
  if (update.due !== null) {
    await queuePublication(
      db,
      workspace,
      {
        channel: row.channel_code,
        id: row.id,
        revision: row.publication_revision + 1
      },
      update.due
    );
  }
};

class PublicationChanged extends Error {}

const prepare = async (
  db: DatabaseAdapter,
  request: ReleaseRequest,
  row: ReleaseSummary,
  data: PublicationData,
  signal: AbortSignal
): Promise<PublicationUpdate> => {
  const result = await db.core
    .readSnapshot(tx => buildPublication(tx, request, data, signal))
    .catch(error => {
      if (error instanceof ReleaseCriteriaError) return error;
      throw error;
    });
  // Whoever made the release can mend the view or the records, and check again
  if (result instanceof ReleaseCriteriaError) {
    return { data: { ...data, state: 'failed', error: result.code }, due: null };
  }
  if (result.capture === undefined) {
    return { data: { ...data, pending_reviews: result.pending }, due: later() };
  }
  const { criteria } = result;
  const plan: PublicationData = {
    ...data,
    targets: result.targets,
    issues: result.issues,
    fingerprint: result.fingerprint,
    product_ids: result.products,
    fill_ids: result.fill,
    pending_reviews: result.pending,
    error: null
  };
  const changedDestination =
    data.state === 'waiting_reviews' &&
    data.targets.some(
      target => target.version !== result.targets.find(item => item.id === target.id)?.version
    );
  const changedSnapshot =
    data.state === 'confirming' &&
    data.options.timing.mode !== 'after_reviews' &&
    result.fingerprint !== data.fingerprint;
  if (data.state === 'checking' || changedDestination || changedSnapshot) {
    return {
      data: {
        ...plan,
        state: 'checked',
        error: changedDestination || changedSnapshot ? 'stale_precheck' : null
      },
      due: null,
      criteria
    };
  }
  if (data.options.timing.mode === 'after_reviews' && result.pending > 0) {
    return { data: { ...plan, state: 'waiting_reviews' }, due: later(), criteria };
  }
  if (!result.targets.some(target => target.status === 'pending')) {
    return { data: { ...plan, state: 'blocked' }, due: null, criteria };
  }
  const awaitingApproval = result.approval_role !== null;
  return {
    data: {
      ...plan,
      approval_role: result.approval_role,
      approval_label: result.approval_label,
      previous_release_id: result.previous_release_id,
      state: awaitingApproval ? 'waiting_approval' : 'scheduled'
    },
    due: awaitingApproval ? null : publicationTime(data),
    capture: row.captured_at === null ? result.capture : undefined,
    criteria
  };
};

const advanceDelivery = async (
  tx: DatabaseAdapter,
  request: ReleaseRequest,
  data: PublicationData
): Promise<PublicationUpdate & { stale?: string }> => {
  const { workspace_id: workspace, channel_code: channel, id, created_by: creator } = request;
  const now = new Date();
  if (
    data.options.timing.mode === 'scheduled' &&
    Date.parse(data.options.timing.at) > now.getTime()
  ) {
    return { data, due: new Date(data.options.timing.at) };
  }
  const targets = data.targets.map(target => ({ ...target }));
  let mayStart = targets.some(target => target.status === 'pending');
  if (mayStart) {
    try {
      await captureAccess(tx, request, now);
    } catch (error) {
      if (!(error instanceof PermanentJobError)) throw error;
      for (const target of targets) if (target.status === 'pending') target.status = 'failed';
      mayStart = false;
    }
  }
  if (
    mayStart &&
    data.approval_role !== null &&
    (data.approved_by === null ||
      !(await mayApproveRelease(tx, workspace, data.approved_by, data.approval_role)))
  ) {
    if (targets.every(target => target.run_id === null)) {
      return {
        data: {
          ...data,
          state: 'waiting_approval',
          approved_by: null,
          approved_name: null,
          approved_at: null
        },
        due: null
      };
    }
    for (const target of targets) if (target.status === 'pending') target.status = 'failed';
    mayStart = false;
  }
  if (mayStart && targets.every(target => target.run_id === null)) {
    for (const planned of targets) {
      if (planned.status === 'failed') continue;
      await tx.deliveries.getTarget(workspace, channel, planned.id, true);
      if (await isStale(tx, planned)) return { ...checkAgain(data), stale: planned.id };
    }
  }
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
    if (!mayStart || planned.status !== 'pending') continue;
    const target = await tx.deliveries.getTarget(workspace, channel, planned.id, true);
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
      planned.rollback &&
      !rollbackGenerationMatches(
        await tx.releases.getRollbackState(target.id),
        target,
        planned.rollback.generation
      )
    ) {
      planned.status = 'failed';
      continue;
    }
    const runId = randomUUID();
    const job = await enqueueJob(
      tx,
      deliveryJobType,
      { target_id: target.id, release_id: id },
      {
        workspaceId: workspace,
        createdBy: creator,
        dedupeKey: `release:${id}:${target.id}`
      }
    );
    const run = newDeliveryRun({
      id: runId,
      target_id: target.id,
      release_id: id,
      job_run_id: job.id,
      trigger_kind: 'schedule',
      created_at: now
    });
    await tx.deliveries.createRun(run);
    planned.run_id = runId;
    planned.status = 'queued';
  }

  const pending = targets.some(target => target.status === 'pending' || target.status === 'queued');
  const sent = targets.some(target => target.status === 'succeeded');
  const issues = targets.some(target => target.status === 'failed' || target.status === 'skipped');
  const state = pending ? 'publishing' : !sent ? 'failed' : issues ? 'partial' : 'published';
  return { data: { ...data, state, targets }, due: pending ? new Date(Date.now() + 2_000) : null };
};

export const createPublicationJob = (db: DatabaseAdapter): JobDefinition<Payload> => ({
  ...publicationJob,
  handler: async context => {
    const { workspaceId: workspace, payload, signal } = context;
    if (workspace === null) throw new PermanentJobError('The release has no workspace');
    const row = await db.releases.getSummary(workspace, payload.channel, payload.id);
    const data = row === null ? null : publicationOf(row);
    if (row === null || data === null || row.publication_revision !== payload.revision) return;
    const request = await db.releases.getRequest(workspace, row.id);
    if (request === null) return;
    const ensureActive = async (tx: DatabaseAdapter) => {
      if ((await tx.jobs.getRunForUpdate(context.runId))?.cancel_requested_at != null) {
        throw new CancelledJobError();
      }
      signal.throwIfAborted();
    };
    try {
      if (
        data.state === 'checking' ||
        data.state === 'confirming' ||
        data.state === 'waiting_reviews'
      ) {
        const update = await prepare(db, request, row, data, signal);
        await context.commitChunk(async tx => {
          await ensureActive(tx);
          await captureAccess(tx, request, new Date());
          await save(tx, workspace, row, update);
          return { checkpoint: row.id, done: 1 };
        });
      } else if (data.state === 'scheduled' || data.state === 'publishing') {
        await context.commitChunk(async tx => {
          await ensureActive(tx);
          await save(tx, workspace, row, await advanceDelivery(tx, request, data));
          return { checkpoint: row.id, done: 1 };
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
    const { id, channel, revision } = parsed.data;
    const row = await db.releases.getSummary(run.workspace_id, channel, id);
    const data = row === null ? null : publicationOf(row);
    if (row !== null && data !== null && row.publication_revision === revision) {
      const workspace = run.workspace_id;
      await db.core.transaction(async tx => {
        const failed = {
          ...data,
          state: 'failed' as const,
          error: 'Release preparation or delivery failed'
        };
        const updated = await tx.releases.updatePublication(workspace, id, revision, {
          data: failed,
          due: null
        });
        if (updated && data.rollback) await notifyRollback(tx, workspace, row, 'failed');
      });
    }
  }
});

export const createPublicationSweep = (
  db: DatabaseAdapter
): JobDefinition<Record<string, never>> => ({
  type: sweepType,
  payloadSchema: z.object({}),
  handler: async ({ signal }) => {
    const now = new Date();
    for (const due of await db.releases.duePublications(now, 50)) {
      signal.throwIfAborted();
      const row = await db.releases.getSummary(due.workspace_id, due.channel_code, due.id);
      if (row === null) continue;
      const run = await queuePublication(
        db,
        due.workspace_id,
        {
          id: due.id,
          channel: due.channel_code,
          revision: row.publication_revision
        },
        now
      );
      const plan = publicationOf(row);
      if (plan === null || run.status !== 'cancelled') continue;
      const dispatchStarted = plan.targets.some(target => target.run_id !== null);
      await db.releases.updatePublication(due.workspace_id, due.id, row.publication_revision, {
        data: dispatchStarted ? plan : { ...plan, state: 'cancelled' },
        due: dispatchStarted ? now : null
      });
    }
  }
});
