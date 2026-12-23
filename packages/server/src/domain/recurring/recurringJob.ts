import { randomUUID } from 'node:crypto';
import { RECURRING_JOB_TYPE, type RecurringReason } from '@hyllahq/api-types/recurringContract';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { SelectionError } from '../bulkActions/selection';
import type { JobDefinition } from '../jobs/jobDefinition';
import { CancelledJobError, PermanentJobError } from '../jobs/jobRetry';
import { setScheduleEnabled } from '../jobs/scheduling';
import type { PublicationData, ReleaseRequest } from '../releases/db/releasesDatabase';
import { queuePublication } from '../releases/publicationJob';
import { buildPublication, fingerprint } from '../releases/publicationPlan';
import { ReleaseCriteriaError } from '../releases/releaseCriteria';
import { releaseLocaleMatches } from '../releases/releaseJob';
import { currentAccess } from '../workspace/currentAccess';
import { capturePublication } from '../workspacePublications/capturePublication';
import { previousRecords } from '../workspacePublications/keptRecords';
import { mayPublish } from '../workspacePublications/publicationAccess';
import { resolveSelections } from '../workspacePublications/resolveSelections';
import { storeVersion } from '../workspacePublications/storeVersion';
import type {
  RecurringDefinitionDb,
  RecurringReleaseDb,
  RecurringRunDb
} from './db/recurringDatabase';
import { notifyApprovers, notifyRun } from './recurringNotifications';
import { REPLACED, releaseOfRun } from './recurringRun';
import { deleteRecurringSchedule, recurringScheduleName } from './recurringSchedule';

const payloadSchema = z.object({ definition_id: z.string() });
type Payload = z.infer<typeof payloadSchema>;

type Counts = Pick<RecurringRunDb, 'matched' | 'sent' | 'held_back'>;
type Stopped = { outcome: 'skipped' | 'failed'; reason: RecurringReason; counts?: Counts };

type PreparedRelease = {
  outcome: 'release';
  request: ReleaseRequest;
  data: PublicationData;
  built: BuiltPublication;
  hash: string;
  counts: Counts;
};
type BuiltPublication = Extract<Awaited<ReturnType<typeof buildPublication>>, { capture: unknown }>;
type PreparedVersion = {
  outcome: 'version';
  captured: Awaited<ReturnType<typeof capturePublication>>;
  /** The version it was compared with to tell what is kept. */
  previous: number | null;
  counts: Counts;
};
type Prepared = Stopped | PreparedRelease | PreparedVersion;

const failed = (reason: RecurringReason): Stopped => ({ outcome: 'failed', reason });
const skipped = (reason: RecurringReason, counts?: Counts): Stopped => ({
  outcome: 'skipped',
  reason,
  counts
});

/** What the owner may do now, or null when that is no longer enough to publish. */
const ownerAccess = async (db: DatabaseAdapter, definition: RecurringDefinitionDb) => {
  const access = await currentAccess(
    db,
    { workspaceId: definition.workspace_id, userId: definition.owner_id, tokenId: null },
    new Date()
  );
  return access !== null && mayPublish(access) ? access : null;
};

const prepareRelease = async (
  tx: DatabaseAdapter,
  definition: RecurringReleaseDb,
  signal: AbortSignal
): Promise<Prepared> => {
  const { workspace_id, channel_code, locale, name, selection, targets, owner_id } = definition;
  const channel = await tx.locales.getChannel(workspace_id, channel_code);
  if (channel === null || !releaseLocaleMatches(channel.locale_codes, locale)) {
    return failed('locale_gone');
  }
  const request: ReleaseRequest = {
    id: randomUUID(),
    workspace_id,
    channel_code,
    locale,
    name,
    created_by: owner_id,
    token_id: null,
    created_at: new Date(),
    job_run_id: null,
    selection
  };
  const data: PublicationData = {
    options: { timing: { mode: 'now' }, targets, exclusions: [] },
    entity_type_id: selection.entity_type_id,
    state: 'checking',
    targets: [],
    issues: [],
    fingerprint: null,
    product_ids: [],
    approval_role: null,
    approval_label: null,
    approved_by: null,
    approved_name: null,
    approved_at: null,
    previous_release_id: null,
    pending_reviews: 0,
    error: null
  };
  const built = await buildPublication(tx, request, data, signal);
  if (built.capture === undefined) throw new Error('The release was not captured');
  // One that cannot be used, or is gone, has no version
  if (built.targets.every(target => target.version === null)) return failed('no_targets');
  const { capture } = built;
  const counts = {
    matched: capture.selected_products,
    sent: capture.selected_products - capture.excluded_products,
    held_back: capture.excluded_products
  };
  if (capture.records === 0) return skipped('nothing_eligible', counts);
  return {
    outcome: 'release',
    request,
    data,
    built,
    hash: fingerprint([
      JSON.parse(capture.snapshot),
      built.targets.map(({ id, version, entity_ids }) => ({ id, version, entity_ids }))
    ]),
    counts
  };
};

const prepareVersion = async (
  tx: DatabaseAdapter,
  publicationId: string,
  access: NonNullable<Awaited<ReturnType<typeof ownerAccess>>>,
  signal: AbortSignal
): Promise<Prepared> => {
  const publication = await tx.workspacePublications.getPublication(publicationId);
  if (publication === null) throw new PermanentJobError('The publication is gone');
  if (publication.status === 'declined' || publication.status === 'disconnected') {
    return failed('not_connected');
  }
  if (publication.selections.length === 0) return failed('nothing_selected');
  const selections = await resolveSelections(tx, publication.workspace_id, publication.selections);
  const previous = await previousRecords(tx, publicationId);
  const captured = await capturePublication(
    tx,
    access,
    { ...publication, selections },
    previous.ids,
    signal
  );
  return {
    outcome: 'version',
    captured,
    previous: previous.latest,
    counts: {
      matched: captured.capture.selected_records,
      sent: captured.items.length,
      held_back: null
    }
  };
};

/** What a run would make now, read as of one moment. */
const prepare = async (
  tx: DatabaseAdapter,
  definition: RecurringDefinitionDb,
  signal: AbortSignal
): Promise<Prepared> => {
  const access = await ownerAccess(tx, definition);
  if (access === null) return failed('owner_access');
  try {
    return definition.publication_id === null
      ? await prepareRelease(tx, definition, signal)
      : await prepareVersion(tx, definition.publication_id, access, signal);
  } catch (error) {
    const reason =
      error instanceof ReleaseCriteriaError
        ? error.code
        : error instanceof SelectionError
          ? error.reason
          : null;
    if (reason !== null) return reason === 'no_matches' ? skipped(reason) : failed(reason);
    if (error instanceof ORPCError) throw new PermanentJobError(error.message);
    throw error;
  }
};

type Result = Pick<
  RecurringRunDb,
  'outcome' | 'reason' | 'release_id' | 'version_number' | 'content_hash'
> & { counts?: Counts };

const stopped = ({ outcome, reason, counts }: Stopped): Result => ({
  outcome,
  reason,
  release_id: null,
  version_number: null,
  content_hash: null,
  counts
});

/** Whether this is what the last published run sent, to every target that could be sent to. */
const isPublished = async (
  tx: DatabaseAdapter,
  definition: RecurringDefinitionDb,
  hash: string
) => {
  const run = await tx.recurring.latestRelease(definition.id, true);
  if (run?.content_hash !== hash) return false;
  const made = await releaseOfRun(tx, definition, run);
  return (
    made?.plan.targets.every(target => target.status !== 'failed' || target.version === null) ??
    false
  );
};

const makeRelease = async (
  tx: DatabaseAdapter,
  definition: RecurringDefinitionDb,
  prepared: PreparedRelease | Stopped
): Promise<Result> => {
  const latest = await tx.recurring.latestRelease(definition.id);
  const earlier = latest && (await releaseOfRun(tx, definition, latest));
  if (earlier && (earlier.plan.state === 'scheduled' || earlier.plan.state === 'publishing')) {
    return stopped(skipped('in_progress', prepared.counts));
  }
  if (earlier?.plan.state === 'waiting_approval') {
    if (
      prepared.outcome === 'release' &&
      !definition.run_unchanged &&
      latest?.content_hash === prepared.hash
    ) {
      return stopped(skipped('waiting_unchanged', prepared.counts));
    }
    // It holds what is no longer so, and approving it later would send that
    const { release, plan } = earlier;
    const cancelled = await tx.releases.updatePublication(
      definition.workspace_id,
      release.id,
      release.publication_revision,
      { data: { ...plan, state: 'cancelled', error: REPLACED }, due: null }
    );
    if (!cancelled) throw new Error('The previous release changed; trying again');
  }
  if (prepared.outcome !== 'release') return stopped(prepared);
  const { request, data, built, hash, counts } = prepared;
  if (!definition.run_unchanged && (await isPublished(tx, definition, hash))) {
    return stopped(skipped('unchanged', counts));
  }
  const now = new Date();
  const waits = built.approval_role !== null;
  const plan: PublicationData = {
    ...data,
    state: waits ? 'waiting_approval' : 'scheduled',
    targets: built.targets,
    issues: built.issues,
    fingerprint: built.fingerprint,
    product_ids: built.products,
    approval_role: built.approval_role,
    approval_label: built.approval_label,
    previous_release_id: built.previous_release_id
  };
  await tx.releases.create(request);
  await tx.releases.updatePublication(request.workspace_id, request.id, 0, {
    data: plan,
    due: waits ? null : now,
    capture: built.capture,
    criteria: built.criteria
  });
  if (!waits) {
    const { workspace_id, channel_code: channel, id } = request;
    await queuePublication(tx, workspace_id, { channel, id, revision: 1 }, now);
  }
  return {
    outcome: 'released',
    reason: null,
    release_id: request.id,
    version_number: null,
    content_hash: hash,
    counts
  };
};

const makeVersion = async (
  tx: DatabaseAdapter,
  definition: RecurringDefinitionDb,
  publicationId: string,
  runId: string,
  { captured, previous, counts }: PreparedVersion
): Promise<Result> => {
  const publication = await tx.workspacePublications.getPublicationForUpdate(publicationId);
  if (publication === null) throw new PermanentJobError('The publication is gone');
  const [latest] = await tx.workspacePublications.listVersions(publicationId, 1);
  if (
    latest?.captured_at === null &&
    (latest.capture_status === 'queued' || latest.capture_status === 'running')
  ) {
    return stopped(skipped('in_progress', counts));
  }
  if ((await tx.workspacePublications.capturedVersion(publicationId)) !== previous) {
    throw new Error('Another version was made meanwhile; trying again');
  }
  const hash = captured.capture.content_hash ?? null;
  if (
    !definition.run_unchanged &&
    previous !== null &&
    hash !== null &&
    (await tx.workspacePublications.getContentHash(publicationId, previous)) === hash
  ) {
    return stopped(skipped('unchanged', counts));
  }
  const number = (latest?.number ?? 0) + 1;
  await tx.workspacePublications.createVersion({
    publication_id: publicationId,
    number,
    created_by: definition.owner_id,
    token_id: null,
    created_at: new Date(),
    capture_run_id: runId
  });
  await storeVersion(tx, publication, number, captured);
  return {
    outcome: 'published',
    reason: null,
    release_id: null,
    version_number: number,
    content_hash: hash,
    counts
  };
};

/** Saves how a run ended or went on, and tells who should know. Does nothing the second time. */
const record = async (
  tx: DatabaseAdapter,
  definition: RecurringDefinitionDb,
  jobRunId: string,
  { counts, ...result }: Result,
  at = new Date()
) => {
  const run: RecurringRunDb = {
    id: randomUUID(),
    definition_id: definition.id,
    job_run_id: jobRunId,
    ...result,
    matched: counts?.matched ?? null,
    sent: result.outcome === 'released' || result.outcome === 'published' ? counts!.sent : null,
    held_back: counts?.held_back ?? null,
    created_at: at
  };
  if (!(await tx.recurring.createRun(run))) return;
  if (run.outcome === 'released') {
    const made = await releaseOfRun(tx, definition, run);
    if (made?.plan.state === 'waiting_approval') {
      await notifyApprovers(tx, definition.workspace_id, made.release, made.plan);
    }
    // How it ends is told when it has been delivered
    return;
  }
  await notifyRun(
    tx,
    definition,
    run,
    run.outcome === 'failed'
      ? { status: 'failed', reason: run.reason ?? 'error' }
      : { status: run.outcome }
  );
};

/** Saves the last run if it was given up without a word, as when its worker went away. */
const recordLost = async (db: DatabaseAdapter, definition: RecurringDefinitionDb) => {
  const schedule = await db.jobs.getScheduleByName(recurringScheduleName(definition.id));
  if (schedule === null) return;
  const { items } = await db.jobs.listRuns({
    scheduleId: schedule.id,
    status: 'failed',
    limit: 1,
    offset: 0
  });
  const [lost] = items;
  if (lost === undefined || (await db.recurring.getRunByJob(lost.id)) !== null) return;
  await db.core.transaction(tx =>
    record(tx, definition, lost.id, stopped(failed('error')), lost.created_at)
  );
};

/**
 * Makes the release or version of a definition as it is now, unless there is nothing new to
 * publish. The release then goes its own way, as one that somebody confirmed.
 */
export const createRecurringJob = (db: DatabaseAdapter): JobDefinition<Payload> => ({
  type: RECURRING_JOB_TYPE,
  payloadSchema,
  handler: async ({ runId, payload, signal, commitChunk }) => {
    const definition = await db.recurring.getDefinition(payload.definition_id);
    if (definition === null) {
      await db.core.transaction(tx => deleteRecurringSchedule(tx, payload.definition_id));
      return { status: 'gone' };
    }
    if ((await db.recurring.getRunByJob(runId)) === null) {
      await recordLost(db, definition);
      const prepared = await db.core.readSnapshot(tx => prepare(tx, definition, signal));
      await commitChunk(async tx => {
        if ((await tx.jobs.getRunForUpdate(runId))?.cancel_requested_at != null) {
          throw new CancelledJobError();
        }
        signal.throwIfAborted();
        const current = await tx.recurring.getDefinitionForUpdate(definition.id);
        if (current === null) throw new PermanentJobError('The definition was deleted');
        const allowed = (await ownerAccess(tx, definition)) !== null;
        let result: Result;
        if (!allowed || (prepared.outcome === 'failed' && prepared.reason === 'owner_access')) {
          result = stopped(failed('owner_access'));
        } else if (prepared.outcome === 'version') {
          result = await makeVersion(tx, definition, definition.publication_id!, runId, prepared);
        } else if (prepared.outcome === 'failed') {
          result = stopped(prepared);
        } else {
          result = await makeRelease(tx, definition, prepared);
        }
        // Whoever edited it meanwhile is the owner now, and may well have access
        if (result.reason === 'owner_access' && current.owner_id === definition.owner_id) {
          const schedule = await tx.jobs.getScheduleByName(recurringScheduleName(definition.id));
          if (schedule !== null) await setScheduleEnabled(tx, schedule.id, false);
          await tx.recurring.updateDefinition({ ...current, pause_reason: 'owner_access' });
        }
        await record(tx, definition, runId, result);
        const done = result.counts?.sent ?? 0;
        return { checkpoint: result.outcome, done, total: done };
      });
    }
    const run = await db.recurring.getRunByJob(runId);
    // Saved already, and failing the job makes it show among the failed ones
    if (run?.outcome === 'failed') throw new PermanentJobError(`The run failed: ${run.reason}`);
    return {
      status: run?.outcome,
      reason: run?.reason,
      release_id: run?.release_id,
      version: run?.version_number
    };
  },
  onFailed: async run => {
    const { definition_id } = payloadSchema.parse(run.payload);
    const definition = await db.recurring.getDefinition(definition_id);
    if (definition === null) return;
    await db.core.transaction(tx => record(tx, definition, run.id, stopped(failed('error'))));
  }
});
