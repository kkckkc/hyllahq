import { randomUUID } from 'node:crypto';
import { RECURRING_JOB_TYPE, type RecurringReason } from '@hyllahq/api-types/recurringContract';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { SelectionError } from '../bulkActions/selection';
import type { JobDefinition } from '../jobs/jobDefinition';
import { CancelledJobError, PermanentJobError } from '../jobs/jobRetry';
import { setScheduleEnabled } from '../jobs/scheduling';
import { capturePublication } from '../workspacePublications/capturePublication';
import { previousRecords } from '../workspacePublications/keptRecords';
import { publisherAccess } from '../workspacePublications/publicationAccess';
import { resolveSelections } from '../workspacePublications/resolveSelections';
import { storeVersion } from '../workspacePublications/storeVersion';
import type { RecurringDefinitionDb, RecurringRunDb } from './db/recurringDatabase';
import { notifyRun } from './recurringNotifications';
import { deleteRecurringSchedule, recurringScheduleName } from './recurringSchedule';

const payloadSchema = z.object({ definition_id: z.string() });
type Payload = z.infer<typeof payloadSchema>;

type Counts = Pick<RecurringRunDb, 'matched' | 'sent'>;
type Stopped = { outcome: 'skipped' | 'failed'; reason: RecurringReason; counts?: Counts };

type PreparedVersion = {
  outcome: 'version';
  captured: Awaited<ReturnType<typeof capturePublication>>;
  /** The version it was compared with to tell what is kept. */
  previous: number | null;
  counts: Counts;
};
type Prepared = Stopped | PreparedVersion;

const failed = (reason: RecurringReason): Stopped => ({ outcome: 'failed', reason });
const skipped = (reason: RecurringReason, counts?: Counts): Stopped => ({
  outcome: 'skipped',
  reason,
  counts
});

/** What the owner may do now, or null when that is no longer enough to publish. */
const ownerAccess = (db: DatabaseAdapter, { workspace_id, owner_id }: RecurringDefinitionDb) =>
  publisherAccess(db, workspace_id, owner_id);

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
      sent: captured.items.length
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
    return await prepareVersion(tx, definition.publication_id, access, signal);
  } catch (error) {
    if (error instanceof SelectionError) {
      return error.reason === 'no_matches' ? skipped(error.reason) : failed(error.reason);
    }
    if (error instanceof ORPCError) throw new PermanentJobError(error.message);
    throw error;
  }
};

type Result = Pick<RecurringRunDb, 'outcome' | 'reason' | 'version_number'> & {
  counts?: Counts;
};

const stopped = ({ outcome, reason, counts }: Stopped): Result => ({
  outcome,
  reason,
  version_number: null,
  counts
});

const makeVersion = async (
  tx: DatabaseAdapter,
  definition: RecurringDefinitionDb,
  runId: string,
  { captured, previous, counts }: PreparedVersion
): Promise<Result> => {
  const publicationId = definition.publication_id;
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
    version_number: number,
    counts
  };
};

/** Saves how a run ended, and tells who should know. Does nothing the second time. */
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
    sent: result.outcome === 'published' ? counts!.sent : null,
    created_at: at
  };
  if (!(await tx.recurring.createRun(run))) return;
  await notifyRun(tx, definition, run);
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

/** Makes a version of the publication as it is now, unless there is nothing new to publish. */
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
          result = await makeVersion(tx, definition, runId, prepared);
        } else {
          result = stopped(prepared);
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
