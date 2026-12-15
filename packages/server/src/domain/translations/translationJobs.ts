import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { findTranslationService } from '../../plugins/extensions';
import type { ReturnedTranslation, TranslationSegment } from '../../plugins/translationServices';
import { createLogger } from '../../utils/logger';
import { createRequest } from '../changeRequests/changeRequestService';
import type { JobRecordErrorInput } from '../jobs/db/jobsDatabase';
import type { JobContext, JobDefinition } from '../jobs/jobDefinition';
import type { SystemSchedule } from '../jobs/scheduling';
import type { LocaleDb } from '../locales/db/localesDatabase';
import { readTitles } from '../variants/variantTree';
import { isValueRefusal, ValueError } from '../values/valueService';
import { toApi } from '../values/valuesOrpc';
import { toAccess } from '../workspace/access';
import type {
  TranslationJobDb,
  TranslationJobItemDb,
  TranslationJobStatus
} from './db/translationsDatabase';
import { applyTranslation } from './translationApply';

const logger = createLogger('translation-jobs');

export const TRANSLATION_SEND_JOB_TYPE = 'translations.send';
export const TRANSLATION_POLL_JOB_TYPE = 'translations.poll';

/** How many returned translations are written in one transaction. */
export const RETURN_CHUNK = 50;

const sendPayloadSchema = z.object({ workspace: z.string(), job_id: z.string() });
type SendPayload = z.infer<typeof sendPayloadSchema>;

const pollPayloadSchema = z.object({
  /** Only this job; every job in progress without it */
  workspace: z.string().optional(),
  job_id: z.string().optional()
});
type PollPayload = z.infer<typeof pollPayloadSchema>;

/** What it takes to queue a run, without what it takes to run it. */
export const translationSendJob = {
  type: TRANSLATION_SEND_JOB_TYPE,
  payloadSchema: sendPayloadSchema
};
export const translationPollJob = {
  type: TRANSLATION_POLL_JOB_TYPE,
  payloadSchema: pollPayloadSchema
};

export const translationPollSchedule: SystemSchedule = {
  name: 'poll-translation-jobs',
  jobType: TRANSLATION_POLL_JOB_TYPE,
  recurrence: { type: 'interval', minutes: 5 }
};

const serviceContext = (job: TranslationJobDb, config: unknown, signal: AbortSignal) => ({
  config,
  workspaceId: job.workspace_id,
  signal
});

/**
 * Ends a job that is still `from`, with the values not returned closed with it. Returns false
 * when the job has moved on meanwhile.
 */
export const finishTranslationJob = (
  db: DatabaseAdapter,
  job: TranslationJobDb,
  from: TranslationJobStatus,
  status: Extract<TranslationJobStatus, 'completed' | 'failed' | 'cancelled'>,
  message: string | null
) =>
  db.core.transaction(async tx => {
    const now = new Date();
    const saved = await tx.translations.updateJob(
      { ...job, status, message, updated_at: now, completed_at: now },
      from
    );
    if (!saved) return false;
    if (status === 'cancelled') await tx.translations.closeSentItems(job.id, 'cancelled', null);
    else {
      await tx.translations.closeSentItems(
        job.id,
        'failed',
        status === 'completed'
          ? 'The service did not return a translation'
          : (message ?? 'The job failed at the service')
      );
    }
    return true;
  });

/** The values of a job as the service is sent them. */
const segmentsOf = async (
  db: DatabaseAdapter,
  job: TranslationJobDb,
  items: readonly TranslationJobItemDb[]
): Promise<TranslationSegment[]> => {
  const attributes = new Map(
    (await db.attributes.listAttributes(job.workspace_id, true)).map(a => [a.id, a])
  );
  const titles = await readTitles(db, job.workspace_id, [
    ...new Set(items.map(item => item.entity_id))
  ]);
  return items.flatMap(item => {
    const attribute = attributes.get(item.attribute_id);
    if (attribute === undefined) return [];
    const config = attribute.config as { max_length?: number };
    return [
      {
        key: item.key,
        entity_id: item.entity_id,
        attribute: attribute.code,
        channel: toApi(item.channel),
        type: attribute.type as 'text' | 'rich_text',
        max_length: config.max_length ?? null,
        source: item.source_value,
        context: {
          title: titles.get(item.entity_id) ?? item.entity_id,
          attribute_label: attribute.label
        }
      }
    ];
  });
};

/**
 * Sends a job to its service. A send that fails is tried again; the job id is given as the key
 * to send it once. A job cancelled while it was sent is cancelled at the service too.
 */
export const createTranslationSendJob = (db: DatabaseAdapter): JobDefinition<SendPayload> => ({
  ...translationSendJob,
  handler: async run => {
    const job = await db.translations.getJob(run.payload.workspace, run.payload.job_id);
    if (job?.status !== 'sending') return { sent: 0 };
    const found = findTranslationService(job.service);
    if (!found) {
      await finishTranslationJob(
        db,
        job,
        'sending',
        'failed',
        `The translation service '${job.service}' is not installed`
      );
      return { sent: 0 };
    }
    const segments = await segmentsOf(db, job, await db.translations.listItems(job.id));
    const context = serviceContext(job, found.config, run.signal);
    const { external_id } = await found.item.submit(
      {
        id: job.id,
        name: job.name,
        source_locale: job.source_locale,
        target_locale: job.locale,
        segments
      },
      context
    );
    const saved = await db.translations.updateJob(
      { ...job, status: 'in_progress', external_id, message: null, updated_at: new Date() },
      'sending'
    );
    if (!saved && found.item.cancel) await found.item.cancel(external_id, context);
    return { sent: segments.length };
  },
  onFailed: async failed => {
    const { workspace, job_id } = sendPayloadSchema.parse(failed.payload);
    const job = await db.translations.getJob(workspace, job_id);
    if (job?.status === 'sending') {
      await finishTranslationJob(
        db,
        job,
        'sending',
        'failed',
        failed.error ?? 'The job could not be sent'
      );
    }
  }
});

/** Who a translation of a job is proposed as: the person who sent the job. */
const senderOf = async (db: DatabaseAdapter, job: TranslationJobDb) => {
  const user = job.created_by === null ? null : await db.auth.getUser(job.created_by);
  if (!user?.is_active) {
    throw new ValueError('The person who sent the job can no longer propose translations');
  }
  return {
    workspaceId: job.workspace_id,
    userId: user.id,
    access: toAccess(user, await db.workspaces.listUserGrants(user.id, job.workspace_id))
  };
};

/**
 * Writes one returned translation, or submits it for review when the locale requires that.
 * Returns why it was refused, or null.
 */
const returnItem = async (
  tx: DatabaseAdapter,
  job: TranslationJobDb,
  locale: LocaleDb,
  label: string,
  item: TranslationJobItemDb,
  returned: ReturnedTranslation,
  runId: string
): Promise<string | null> => {
  const outcome = {
    ...item,
    value: returned.value ?? null,
    details: returned.details ?? null,
    error: null,
    returned_at: new Date()
  };
  try {
    await tx.core.savepoint(async inner => {
      if (!locale.review_translations) {
        await applyTranslation(
          inner,
          { actor: job.created_by, job: runId, message: `Translation from ${label}: ${job.name}` },
          job,
          item,
          returned.value
        );
        await inner.translations.updateItem({ ...outcome, status: 'applied' });
        return;
      }
      const attribute = await inner.attributes.getAttribute(job.workspace_id, item.attribute_id);
      if (attribute === null) throw new ValueError('Attribute not found');
      const { request } = await createRequest(inner, await senderOf(inner, job), {
        entity_id: item.entity_id,
        title: `Translation into ${locale.label} from ${label}: ${attribute.label}`,
        items: [
          {
            attribute_id: item.attribute_id,
            locale: job.locale,
            channel: toApi(item.channel),
            value: returned.value
          }
        ],
        submit: true
      });
      await inner.translations.updateItem({
        ...outcome,
        status: 'submitted',
        change_request_id: request.id
      });
    });
    return null;
  } catch (error) {
    const refused = error instanceof ORPCError || (error instanceof Error && isValueRefusal(error));
    if (!refused) throw error;
    await tx.translations.updateItem({ ...outcome, status: 'failed', error: error.message });
    return error.message;
  }
};

/** Asks the service how a job stands, and writes what it returned. Returns how many it wrote. */
const pollJob = async (
  db: DatabaseAdapter,
  run: JobContext<PollPayload>,
  job: TranslationJobDb
): Promise<number> => {
  const found = findTranslationService(job.service);
  if (!found) {
    await finishTranslationJob(
      db,
      job,
      'in_progress',
      'failed',
      `The translation service '${job.service}' is not installed`
    );
    return 0;
  }
  const locale = await db.locales.getLocale(job.workspace_id, job.locale);
  if (locale === null) {
    await finishTranslationJob(
      db,
      job,
      'in_progress',
      'failed',
      `Locale '${job.locale}' not found`
    );
    return 0;
  }
  const state = await found.item.poll(
    job.external_id!,
    serviceContext(job, found.config, run.signal)
  );
  // A key returned twice in one answer counts once, the last
  const byKey = new Map(state.translations.map(translation => [translation.key, translation]));
  const keys = [...byKey.keys()];
  let written = 0;
  for (let start = 0; start < keys.length; start += RETURN_CHUNK) {
    run.signal.throwIfAborted();
    const page = keys.slice(start, start + RETURN_CHUNK);
    await run.commitChunk(async tx => {
      // Values returned before, or no longer at the service, are left as they are
      const items = (await tx.translations.getItems(job.id, page)).filter(
        item => item.status === 'sent'
      );
      const errors: JobRecordErrorInput[] = [];
      for (const item of items) {
        const refused = await returnItem(
          tx,
          job,
          locale,
          found.item.label,
          item,
          byKey.get(item.key)!,
          run.runId
        );
        if (refused !== null) {
          errors.push({
            record_ref: item.entity_id,
            record_key: null,
            entity_id: item.entity_id,
            field: `${item.attribute_id}:${job.locale}:${toApi(item.channel)}`,
            code: 'invalid_value',
            message: refused
          });
        }
      }
      written += items.length - errors.length;
      return {
        done: items.length,
        changed: items.length - errors.length,
        failed: errors.length,
        errors,
        checkpoint: null
      };
    });
  }
  const message = state.message ?? null;
  if (state.status !== 'in_progress') {
    await finishTranslationJob(db, job, 'in_progress', state.status, message);
  } else if (message !== job.message) {
    await db.translations.updateJob({ ...job, message, updated_at: new Date() }, 'in_progress');
  }
  return written;
};

/**
 * Asks the services for the jobs they are working on and writes the translations they returned.
 * A job whose service cannot be reached keeps the error as its message and is asked again next
 * time.
 */
export const createTranslationPollJob = (db: DatabaseAdapter): JobDefinition<PollPayload> => ({
  ...translationPollJob,
  handler: async run => {
    const { workspace, job_id } = run.payload;
    const jobs =
      workspace !== undefined && job_id !== undefined
        ? [await db.translations.getJob(workspace, job_id)].filter(
            (job): job is TranslationJobDb => job?.status === 'in_progress'
          )
        : await db.translations.listJobsInProgress();
    let written = 0;
    let unreachable = 0;
    for (const job of jobs) {
      run.signal.throwIfAborted();
      try {
        written += await pollJob(db, run, job);
      } catch (error) {
        if (run.signal.aborted) throw error;
        unreachable++;
        logger.error(`Could not check translation job ${job.id}`, error);
        const current = await db.translations.getJob(job.workspace_id, job.id);
        if (current?.status === 'in_progress') {
          await db.translations.updateJob(
            {
              ...current,
              message: error instanceof Error ? error.message : String(error),
              updated_at: new Date()
            },
            'in_progress'
          );
        }
      }
    }
    return { jobs: jobs.length, written, unreachable };
  }
});
