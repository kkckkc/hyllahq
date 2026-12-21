import { AI_TRANSLATION_SERVICE } from '@hyllahq/api-types/translationsContract';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { findTranslationService } from '../../plugins/extensions';
import type { ReturnedTranslation, TranslationSegment } from '../../plugins/translationServices';
import { loadExternalConnectorConfig } from '../../config';
import { createLogger } from '../../utils/logger';
import {
  type ExternalConnectorEnv,
  isExternalConnector,
  loadExternalTranslationService
} from '../externalConnectors/externalConnector';
import { PermanentJobError } from '../jobs/jobRetry';
import { resolveModelSettings } from '../ai/aiModel';
import type { AiDependencies } from '../ai/aiProviders';
import { createRequest, stage } from '../changeRequests/changeRequestService';
import type { JobRecordErrorInput } from '../jobs/db/jobsDatabase';
import type { JobContext, JobDefinition } from '../jobs/jobDefinition';
import type { SystemSchedule } from '../jobs/scheduling';
import type { LocaleDb } from '../locales/db/localesDatabase';
import { readTitles } from '../variants/variantTree';
import { isValueRefusal, requireWritable, ValueError } from '../values/valueService';
import { toApi } from '../values/valuesOrpc';
import { createAssistant } from '../translationMemory/assistance';
import { toAccess } from '../workspace/access';
import type { Access } from '@hyllahq/api-types/permissions';
import { valueReachesOf } from '../workspace/recordAccess';
import { AI_TRANSLATION_LABEL, translateSegment } from './aiTranslation';
import type {
  TranslationJobDb,
  TranslationJobItemDb,
  TranslationJobStatus
} from './db/translationsDatabase';
import { applyTranslation } from './translationApply';
import { translationSource } from '@hyllahq/api-types/attributeOwnership';

const logger = createLogger('translation-jobs');

export const TRANSLATION_SEND_JOB_TYPE = 'translations.send';
export const TRANSLATION_POLL_JOB_TYPE = 'translations.poll';

/** How many returned translations are written in one transaction. */
export const RETURN_CHUNK = 50;

const sendPayloadSchema = z.object({
  workspace: z.string(),
  job_id: z.string(),
  /** The bundle of a sandboxed service, so that a retry translates with the same version */
  bundle_id: z.string().optional()
});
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

/** Services the send job translates with itself, so that they are never polled. */
export const isInlineService = (service: string) =>
  service === AI_TRANSLATION_SERVICE || isExternalConnector(service);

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

/** How many records the AI model translates at a time. */
const AI_CONCURRENCY = 4;

const isRefusal = (error: unknown): error is Error =>
  error instanceof ORPCError || (error instanceof Error && isValueRefusal(error));

/** The values of a job as the service is sent them. */
const segmentsOf = async (
  db: DatabaseAdapter,
  job: TranslationJobDb,
  items: readonly TranslationJobItemDb[],
  /** What the sender can read; without it no earlier translations are given */
  access: Access | null,
  reaches?: Awaited<ReturnType<typeof valueReachesOf>>
): Promise<TranslationSegment[]> => {
  const attributes = new Map(
    (await db.attributes.listAttributes(job.workspace_id, true)).map(a => [a.id, a])
  );
  const titles = await readTitles(
    db,
    job.workspace_id,
    [...new Set(items.map(item => item.entity_id))],
    reaches
  );
  const assistant = await createAssistant(
    db,
    job.workspace_id,
    { locale: job.locale, sourceLocale: job.source_locale },
    access
  );
  const segments: TranslationSegment[] = [];
  for (const item of items) {
    const attribute = attributes.get(item.attribute_id);
    if (attribute === undefined) continue;
    const config = attribute.config as { max_length?: number };
    const source = typeof item.source_value === 'string' ? item.source_value : null;
    const glossary = source === null ? [] : assistant.glossary(source);
    const memory =
      source === null
        ? []
        : await assistant.memory({
            entity_id: item.entity_id,
            attribute_id: item.attribute_id,
            catalog: item.catalog,
            channel: item.channel,
            source
          });
    segments.push({
      key: item.key,
      entity_id: item.entity_id,
      attribute: attribute.code,
      catalog: toApi(item.catalog),
      channel: toApi(item.channel),
      type: attribute.type as 'text' | 'rich_text',
      max_length: config.max_length ?? null,
      source: item.source_value,
      context: {
        title: titles.get(item.entity_id) ?? item.entity_id,
        attribute_label: attribute.label
      },
      ...(glossary.length === 0 ? {} : { glossary }),
      ...(memory.length === 0
        ? {}
        : {
            memory: memory.map(({ score, entry }) => ({
              source: entry.source_text,
              target: entry.target_text,
              score
            }))
          })
    });
  }
  return segments;
};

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
 * Submits translations of one record for approval as one change request, as the person who sent
 * the job. Run inside a transaction.
 */
const submitForReview = async (
  tx: DatabaseAdapter,
  job: TranslationJobDb,
  locale: LocaleDb,
  label: string,
  returned: readonly TranslationJobItemDb[]
) => {
  const attributes = new Map(
    (await tx.attributes.listAttributes(job.workspace_id, true)).map(a => [a.id, a.label])
  );
  const names = [
    ...new Set(
      returned.map(item => {
        const name = attributes.get(item.attribute_id);
        if (name === undefined) throw new ValueError('Attribute not found');
        return name;
      })
    )
  ];
  const { request } = await createRequest(tx, await senderOf(tx, job), {
    entity_id: returned[0]!.entity_id,
    title: `Translation into ${locale.label} from ${label}: ${names.join(', ')}`.slice(0, 200),
    items: returned.map(item => ({
      attribute_id: item.attribute_id,
      locale: job.locale,
      catalog: toApi(item.catalog),
      channel: toApi(item.channel),
      value: item.value
    })),
    submit: true
  });
  for (const item of returned) {
    await tx.translations.updateItem({
      ...item,
      status: 'submitted',
      change_request_id: request.id
    });
  }
};

const itemError = (job: TranslationJobDb, item: TranslationJobItemDb, message: string) => ({
  record_ref: item.entity_id,
  record_key: null,
  entity_id: item.entity_id,
  field: `${item.attribute_id}:${job.locale}:${toApi(item.catalog)}:${toApi(item.channel)}`,
  code: 'invalid_value',
  message
});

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
      await submitForReview(inner, job, locale, label, [outcome]);
    });
    return null;
  } catch (error) {
    if (!isRefusal(error)) throw error;
    await tx.translations.updateItem({ ...outcome, status: 'failed', error: error.message });
    return error.message;
  }
};

/** What the model made of one value: a translation, or why there is none. */
type Translated = { key: string; value: unknown; error: string | null };

/**
 * Writes what the model made of some records: a change request for each record with the values
 * that can be proposed, and the reason on those that cannot. Returns the errors.
 */
const submitTranslated = async (
  tx: DatabaseAdapter,
  job: TranslationJobDb,
  locale: LocaleDb,
  model: string,
  records: readonly (readonly Translated[])[]
) => {
  const errors: JobRecordErrorInput[] = [];
  let submitted = 0;
  for (const translated of records) {
    const byKey = new Map(translated.map(translation => [translation.key, translation]));
    // Values of a job cancelled meanwhile are left as they are
    const items = (await tx.translations.getItems(job.id, [...byKey.keys()])).filter(
      item => item.status === 'sent'
    );
    const good: TranslationJobItemDb[] = [];
    const refuse = async (item: TranslationJobItemDb, message: string) => {
      await tx.translations.updateItem({
        ...item,
        status: 'failed',
        error: message,
        returned_at: new Date()
      });
      errors.push(itemError(job, item, message));
    };
    for (const item of items) {
      const { value, error } = byKey.get(item.key)!;
      const outcome = {
        ...item,
        value: value ?? null,
        details: { model },
        error: null,
        returned_at: new Date()
      };
      if (error !== null) {
        await refuse(outcome, error);
        continue;
      }
      try {
        await requireWritable(tx, job.workspace_id, {
          entityId: item.entity_id,
          attributeId: item.attribute_id,
          locale: job.locale,
          catalog: item.catalog,
          channel: item.channel,
          source: translationSource(job.service)
        });
        await stage(
          tx,
          await senderOf(tx, job),
          item.entity_id,
          [
            {
              attribute_id: item.attribute_id,
              locale: job.locale,
              catalog: toApi(item.catalog),
              channel: toApi(item.channel),
              value
            }
          ],
          job.id
        );
        good.push(outcome);
      } catch (refusal) {
        if (!isRefusal(refusal)) throw refusal;
        await refuse(outcome, refusal.message);
      }
    }
    if (good.length === 0) continue;
    try {
      await tx.core.savepoint(inner =>
        submitForReview(inner, job, locale, AI_TRANSLATION_LABEL, good)
      );
      submitted += good.length;
    } catch (refusal) {
      if (!isRefusal(refusal)) throw refusal;
      for (const item of good) await refuse(item, refusal.message);
    }
  }
  return { errors, submitted };
};

/**
 * Translates the values of a job with the AI model, record by record, and submits them for
 * approval. A retried run goes on with the values not done. Returns how many it submitted.
 */
const translateJob = async (
  db: DatabaseAdapter,
  ai: Pick<AiDependencies, 'config' | 'model'>,
  run: JobContext<SendPayload>,
  job: TranslationJobDb
): Promise<number> => {
  if (job.status === 'sending') {
    const saved = await db.translations.updateJob(
      { ...job, status: 'in_progress', updated_at: new Date() },
      'sending'
    );
    if (!saved) return 0;
  } else if (job.status !== 'in_progress') {
    return 0;
  }
  const current = { ...job, status: 'in_progress' as const };
  const fail = async (message: string) => {
    await finishTranslationJob(db, current, 'in_progress', 'failed', message);
    return 0;
  };
  const settings = resolveModelSettings(await db.ai.getConfig(job.workspace_id), ai.config);
  if (!settings) return fail('The AI model is unavailable');
  const locale = await db.locales.getLocale(job.workspace_id, job.locale);
  if (locale === null) return fail(`Locale '${job.locale}' not found`);
  let access: Awaited<ReturnType<typeof senderOf>>['access'];
  try {
    ({ access } = await senderOf(db, job));
  } catch (error) {
    if (!isRefusal(error)) throw error;
    return fail(error.message);
  }

  const items = (await db.translations.listItems(job.id)).filter(item => item.status === 'sent');
  // The model is told only what the sender may read
  const reaches = await valueReachesOf(db, access, job.workspace_id, [
    ...new Set(items.map(item => item.entity_id))
  ]);
  const records = Map.groupBy(await segmentsOf(db, job, items, access, reaches), s => s.entity_id);
  const pending = [...records.values()];

  const translate = async (segments: readonly TranslationSegment[]) => {
    const translated: Translated[] = [];
    for (const segment of segments) {
      try {
        const timeout = AbortSignal.timeout(ai.config.timeoutMs);
        const value = await translateSegment(
          ai.model,
          settings,
          segment,
          { source: job.source_locale, target: job.locale },
          AbortSignal.any([run.signal, timeout])
        );
        translated.push({ key: segment.key, value, error: null });
      } catch (error) {
        if (run.signal.aborted) throw error;
        logger.error(`Could not translate a value of translation job ${job.id}`, error);
        translated.push({
          key: segment.key,
          value: null,
          error: 'The model could not translate the value'
        });
      }
    }
    return translated;
  };

  let written = 0;
  for (let start = 0; start < pending.length; start += AI_CONCURRENCY) {
    run.signal.throwIfAborted();
    // Cancelled meanwhile: the model is not asked for more
    if ((await db.translations.getJob(job.workspace_id, job.id))?.status !== 'in_progress') break;
    const translated = await Promise.all(
      pending.slice(start, start + AI_CONCURRENCY).map(translate)
    );
    await run.commitChunk(async tx => {
      const { errors, submitted } = await submitTranslated(
        tx,
        job,
        locale,
        settings.model,
        translated
      );
      written += submitted;
      return {
        done: submitted + errors.length,
        changed: submitted,
        failed: errors.length,
        errors,
        checkpoint: null
      };
    });
  }

  const counts = await db.translations.countItems([job.id]);
  const has = (status: string) => counts.some(c => c.status === status && c.count > 0);
  // Nothing came through: say so on the job, rather than that it is done
  if (has('failed') && !has('submitted')) {
    await finishTranslationJob(
      db,
      current,
      'in_progress',
      'failed',
      'The model could not translate any of the values'
    );
  } else {
    await finishTranslationJob(db, current, 'in_progress', 'completed', null);
  }
  return written;
};

/**
 * Translates the values of a job with a sandboxed service, a chunk at a time. What the service
 * returns is written as for a polled service. A retried run goes on with the values not done,
 * with the bundle the job started with. Returns how many it wrote.
 */
const translateInSandbox = async (
  db: DatabaseAdapter,
  external: ExternalConnectorEnv,
  run: JobContext<SendPayload>,
  job: TranslationJobDb
): Promise<number> => {
  if (job.status === 'sending') {
    const saved = await db.translations.updateJob(
      { ...job, status: 'in_progress', updated_at: new Date() },
      'sending'
    );
    if (!saved) return 0;
  } else if (job.status !== 'in_progress') {
    return 0;
  }
  const current = { ...job, status: 'in_progress' as const };
  const fail = async (message: string) => {
    await finishTranslationJob(db, current, 'in_progress', 'failed', message);
    return 0;
  };
  const locale = await db.locales.getLocale(job.workspace_id, job.locale);
  if (locale === null) return fail(`Locale '${job.locale}' not found`);
  let access: Awaited<ReturnType<typeof senderOf>>['access'];
  try {
    ({ access } = await senderOf(db, job));
  } catch (error) {
    if (!isRefusal(error)) throw error;
    return fail(error.message);
  }
  let service: Awaited<ReturnType<typeof loadExternalTranslationService>>;
  try {
    service = await loadExternalTranslationService(
      db,
      external,
      job.workspace_id,
      job.service,
      run.payload.bundle_id
    );
  } catch (error) {
    if (!(error instanceof PermanentJobError)) throw error;
    return fail(error.message);
  }

  const items = (await db.translations.listItems(job.id)).filter(item => item.status === 'sent');
  const reaches = await valueReachesOf(db, access, job.workspace_id, [
    ...new Set(items.map(item => item.entity_id))
  ]);
  const segments = await segmentsOf(db, job, items, access, reaches);

  let written = 0;
  for (let start = 0; start < segments.length; start += RETURN_CHUNK) {
    run.signal.throwIfAborted();
    // Cancelled meanwhile: the service is not asked for more
    if ((await db.translations.getJob(job.workspace_id, job.id))?.status !== 'in_progress') break;
    const chunk = segments.slice(start, start + RETURN_CHUNK);
    let result: Awaited<ReturnType<typeof service.translate>>;
    try {
      result = await service.translate(
        { source_locale: job.source_locale, target_locale: job.locale, segments: chunk },
        run.signal
      );
    } catch (error) {
      if (!(error instanceof PermanentJobError)) throw error;
      return written + (await fail(error.message));
    }
    const byKey = new Map(result.translations.map(translation => [translation.key, translation]));
    await run.commitChunk(async tx => {
      const open = (
        await tx.translations.getItems(
          job.id,
          chunk.map(s => s.key)
        )
      ).filter(item => item.status === 'sent');
      const errors: JobRecordErrorInput[] = [];
      for (const item of open) {
        const returned = byKey.get(item.key);
        const message =
          returned === undefined
            ? (result.errors.get(item.key) ?? 'The service did not translate the value')
            : await returnItem(tx, job, locale, service.label, item, returned, run.runId);
        if (message === null) continue;
        if (returned === undefined) {
          await tx.translations.updateItem({
            ...item,
            status: 'failed',
            error: message,
            returned_at: new Date()
          });
        }
        errors.push(itemError(job, item, message));
      }
      written += open.length - errors.length;
      return {
        done: open.length,
        changed: open.length - errors.length,
        failed: errors.length,
        errors,
        checkpoint: null
      };
    });
  }

  const counts = await db.translations.countItems([job.id]);
  const has = (status: string) => counts.some(c => c.status === status && c.count > 0);
  const latest = await db.translations.getJob(job.workspace_id, job.id);
  if (latest?.status === 'in_progress') {
    // Nothing came through: say so on the job, rather than that it is done
    if (has('failed') && !has('applied') && !has('submitted')) {
      await finishTranslationJob(
        db,
        current,
        'in_progress',
        'failed',
        'The service could not translate any of the values'
      );
    } else {
      await finishTranslationJob(db, current, 'in_progress', 'completed', null);
    }
  }
  return written;
};

/**
 * Sends a job to its service. A send that fails is tried again; the job id is given as the key
 * to send it once. A job cancelled while it was sent is cancelled at the service too. A job for
 * the AI model is translated here.
 */
export const createTranslationSendJob = (
  db: DatabaseAdapter,
  ai: Pick<AiDependencies, 'config' | 'model'>,
  external: ExternalConnectorEnv = { config: loadExternalConnectorConfig({}) }
): JobDefinition<SendPayload> => ({
  ...translationSendJob,
  handler: async run => {
    const job = await db.translations.getJob(run.payload.workspace, run.payload.job_id);
    if (job?.service === AI_TRANSLATION_SERVICE) {
      return { sent: await translateJob(db, ai, run, job) };
    }
    if (job && isExternalConnector(job.service)) {
      return { sent: await translateInSandbox(db, external, run, job) };
    }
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
    // A sender who has since lost their account is not given earlier translations
    const access = await senderOf(db, job).then(
      sender => sender.access,
      error => {
        if (!isRefusal(error)) throw error;
        return null;
      }
    );
    const segments = await segmentsOf(db, job, await db.translations.listItems(job.id), access);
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
    if (
      job?.status === 'sending' ||
      (job?.status === 'in_progress' && isInlineService(job.service))
    ) {
      await finishTranslationJob(
        db,
        job,
        job.status,
        'failed',
        failed.error ?? 'The job could not be sent'
      );
    }
  }
});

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
          errors.push(itemError(job, item, refused));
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
        : // Jobs for the AI model and sandboxed services are done by the run that sends them
          (await db.translations.listJobsInProgress()).filter(job => !isInlineService(job.service));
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
