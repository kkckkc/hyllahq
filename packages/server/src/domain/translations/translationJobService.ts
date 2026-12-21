import { sourceScope, type ValueScope } from '../values/valueScope';
import { randomUUID } from 'node:crypto';
import type { Access } from '@hyllahq/api-types/permissions';
import {
  AI_TRANSLATION_SERVICE,
  MAX_AI_TRANSLATION_JOB_VALUES,
  MAX_TRANSLATION_JOB_VALUES,
  type TranslationJob,
  type TranslationJobDetail,
  type TranslationProvenance
} from '@hyllahq/api-types/translationsContract';
import { ORPCError } from '@orpc/server';
import type { AiConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { findTranslationService, listTranslationServices } from '../../plugins/extensions';
import { isExternalConnector } from '../externalConnectors/externalConnector';
import {
  findExternalTranslationService,
  listExternalTranslationServices
} from './externalTranslationServices';
import { resolveModelSettings } from '../ai/aiModel';
import { enqueueJob } from '../jobs/enqueueJob';
import { entityChain, readValues } from '../values/valueService';
import { toApi, toStored } from '../values/valuesOrpc';
import { valueReachesOf } from '../workspace/recordAccess';
import { AI_TRANSLATION_LABEL } from './aiTranslation';
import type {
  TranslationJobDb,
  TranslationJobItemDb,
  TranslationWorkRow
} from './db/translationsDatabase';
import {
  finishTranslationJob,
  isInlineService,
  translationPollJob,
  translationSendJob
} from './translationJobs';
import { editReachAt, requireTranslatable, scopeFor } from './translationService';

const MAX_FAILED_ITEMS = 100;
/** How many values of the queue are read at a time when a job is put together. */
const QUEUE_PAGE = 1000;

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });
const jobNotFound = () => new ORPCError('NOT_FOUND', { message: 'Translation job not found' });

const valueKey = (
  row: Pick<TranslationWorkRow, 'entity_id' | 'attribute_id' | 'catalog' | 'channel'>
) => `${row.entity_id}/${row.attribute_id}/${toApi(row.catalog)}/${toApi(row.channel)}`;

const hasModel = async (db: DatabaseAdapter, workspace: string, config: AiConfig) =>
  resolveModelSettings(await db.ai.getConfig(workspace), config) !== null;

/** The services values can be sent to: the AI model when there is one, then those of plugins. */
export const listServices = async (db: DatabaseAdapter, workspace: string, ai: AiConfig) => [
  ...((await hasModel(db, workspace, ai))
    ? [{ code: AI_TRANSLATION_SERVICE, label: AI_TRANSLATION_LABEL }]
    : []),
  ...listTranslationServices().map(({ code, item }) => ({ code, label: item.label })),
  ...(await listExternalTranslationServices(db, workspace)).map(({ code, label }) => ({
    code,
    label
  }))
];

const serviceLabel = (code: string) =>
  code === AI_TRANSLATION_SERVICE
    ? AI_TRANSLATION_LABEL
    : (findTranslationService(code)?.item.label ?? null);

const personOf = async (db: DatabaseAdapter, id: string | null) => {
  if (id === null) return null;
  const user = await db.auth.getUser(id);
  return user === null ? null : { id, name: user.display_name };
};

/** Jobs as the API returns them, with where their values stand. */
const toApiJobs = async (
  db: DatabaseAdapter,
  jobs: readonly TranslationJobDb[]
): Promise<TranslationJob[]> => {
  const counts = await db.translations.countItems(jobs.map(job => job.id));
  const people = new Map(
    await Promise.all(
      [...new Set(jobs.map(job => job.created_by).filter(id => id !== null))].map(
        async id => [id, await personOf(db, id)] as const
      )
    )
  );
  return jobs.map(job => {
    const items = { total: 0, sent: 0, applied: 0, submitted: 0, failed: 0, cancelled: 0 };
    for (const count of counts) {
      if (count.job_id !== job.id) continue;
      items[count.status] += count.count;
      items.total += count.count;
    }
    return {
      id: job.id,
      service: job.service,
      service_label: serviceLabel(job.service),
      name: job.name,
      locale: job.locale,
      source_locale: job.source_locale,
      status: job.status,
      external_id: job.external_id,
      message: job.message,
      created_by: job.created_by === null ? null : (people.get(job.created_by) ?? null),
      created_at: job.created_at.toISOString(),
      updated_at: job.updated_at.toISOString(),
      completed_at: job.completed_at?.toISOString() ?? null,
      items
    };
  });
};

const toApiJob = async (db: DatabaseAdapter, job: TranslationJobDb) =>
  (await toApiJobs(db, [job]))[0]!;

/** A job of a locale the user may translate into; others are not found. */
const requireJob = async (db: DatabaseAdapter, access: Access, workspace: string, id: string) => {
  const job = await db.translations.getJob(workspace, id);
  if (job === null || !editReachAt(access, job.locale).held) throw jobNotFound();
  return job;
};

/**
 * The values of the queue a job takes: those asked for, or every one still to translate, in the
 * order of the queue. Values at a service or in review are not to translate.
 */
const pickValues = async (
  db: DatabaseAdapter,
  workspace: string,
  scope: NonNullable<Awaited<ReturnType<typeof scopeFor>>>,
  wanted: Set<string> | null,
  most: number
) => {
  const picked: TranslationWorkRow[] = [];
  let after: TranslationWorkRow | undefined;
  for (;;) {
    const rows = await db.translations.listQueue(workspace, {
      ...scope,
      statuses: ['missing', 'outdated'],
      stage: 'open',
      ...(after === undefined ? {} : { after }),
      limit: QUEUE_PAGE
    });
    for (const row of rows) {
      if (wanted === null || wanted.has(valueKey(row))) picked.push(row);
      if (picked.length === (wanted?.size ?? most)) return picked;
    }
    if (rows.length < QUEUE_PAGE) return picked;
    after = rows.at(-1);
  }
};

/**
 * Puts values to translate into a locale together as a job for a translation service, and queues
 * sending it. Values whose source has no value are left out.
 */
export const sendJob = async (
  db: DatabaseAdapter,
  access: Access,
  userId: string,
  workspace: string,
  ai: AiConfig,
  input: {
    locale: string;
    service: string;
    name?: string | undefined;
    entity_type_id?: string | undefined;
    items?:
      | { entity_id: string; attribute_id: string; catalog: string; channel: string }[]
      | undefined;
  }
): Promise<TranslationJob> => {
  const isAi = input.service === AI_TRANSLATION_SERVICE;
  const external = isExternalConnector(input.service)
    ? await findExternalTranslationService(db, workspace, input.service)
    : undefined;
  const service = isAi
    ? (await hasModel(db, workspace, ai))
      ? { code: AI_TRANSLATION_SERVICE }
      : undefined
    : isExternalConnector(input.service)
      ? external
      : findTranslationService(input.service);
  if (!service) throw new ORPCError('NOT_FOUND', { message: 'Translation service not found' });
  // The AI model and sandboxed services translate in the job itself
  const most = isAi || external ? MAX_AI_TRANSLATION_JOB_VALUES : MAX_TRANSLATION_JOB_VALUES;
  if ((input.items?.length ?? 0) > most) {
    throw badRequest(`The service takes at most ${most} values in a job`);
  }
  const locale = await requireTranslatable(db, workspace, input.locale);
  const scope = await scopeFor(db, access, workspace, locale, input.entity_type_id);
  if (scope === null) {
    throw new ORPCError('FORBIDDEN', {
      message: 'You do not have access to change values at this locale'
    });
  }
  const wanted =
    input.items === undefined
      ? null
      : new Set(
          input.items.map(item =>
            valueKey({
              ...item,
              catalog: toStored(item.catalog),
              channel: toStored(item.channel)
            })
          )
        );
  const rows = await pickValues(db, workspace, scope, wanted, most);
  if (wanted !== null && rows.length < wanted.size) {
    const found = new Set(rows.map(valueKey));
    const missing = [...wanted].filter(key => !found.has(key));
    throw badRequest(
      `Not missing or outdated, or already at a translation service or in review: ${missing.join(', ')}`
    );
  }

  // The source as the record shows it now, and the change it was last changed by
  const reaches = await valueReachesOf(
    db,
    access,
    workspace,
    rows.map(row => row.entity_id)
  );
  const jobId = randomUUID();
  const items: TranslationJobItemDb[] = [];
  for (const row of rows) {
    const source = (
      await readValues(
        db,
        workspace,
        row.entity_id,
        { locale: locale.fallback_code, catalog: row.catalog, channel: row.channel },
        { readable: reaches(row.entity_id) }
      )
    ).find(value => value.attribute_id === row.attribute_id)?.value;
    if (source === undefined || source === null || source === '') continue;
    const chain = await entityChain(db, workspace, row.entity_id);
    items.push({
      job_id: jobId,
      key: valueKey(row),
      workspace_id: workspace,
      entity_id: row.entity_id,
      attribute_id: row.attribute_id,
      locale: locale.code,
      catalog: row.catalog,
      channel: row.channel,
      source_value: source,
      source_sequence: await db.values.latestChangeSequence(
        workspace,
        chain,
        row.attribute_id,
        await sourceScope(db, workspace, locale.fallback_code, row)
      ),
      status: 'sent',
      value: null,
      details: null,
      change_request_id: null,
      error: null,
      returned_at: null
    });
  }
  if (items.length === 0) throw badRequest('There is nothing to translate');

  const now = new Date();
  const job: TranslationJobDb = {
    id: jobId,
    workspace_id: workspace,
    service: service.code,
    name: input.name ?? `Translation into ${locale.label}`,
    locale: locale.code,
    source_locale: locale.fallback_code,
    status: 'sending',
    external_id: null,
    message: null,
    created_by: userId,
    created_at: now,
    updated_at: now,
    completed_at: null
  };
  await db.core.transaction(async tx => {
    await tx.translations.insertJob(job, items);
    await enqueueJob(
      tx,
      translationSendJob,
      {
        workspace,
        job_id: jobId,
        // Retries translate with the bundle pinned now
        ...(external ? { bundle_id: external.bundleId } : {})
      },
      { workspaceId: workspace, createdBy: userId, dedupeKey: `translation-send:${jobId}` }
    );
  });
  return toApiJob(db, job);
};

const decodeCursor = (cursor: string) => {
  try {
    const [created_at, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as unknown[];
    if (typeof created_at === 'string' && typeof id === 'string') {
      const date = new Date(created_at);
      if (!Number.isNaN(date.getTime())) return { created_at: date, id };
    }
  } catch {
    // Reported below
  }
  throw badRequest('Invalid cursor');
};

const encodeCursor = (job: TranslationJobDb) =>
  Buffer.from(JSON.stringify([job.created_at.toISOString(), job.id])).toString('base64url');

/** The jobs of the locales the user may translate into, newest first. */
export const listJobs = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  input: { locale?: string | undefined; cursor?: string | undefined; limit: number }
) => {
  const items: TranslationJobDb[] = [];
  let before = input.cursor === undefined ? undefined : decodeCursor(input.cursor);
  // Jobs of locales out of reach are skipped, so read on until the page is full
  for (;;) {
    const page = await db.translations.listJobs(workspace, {
      ...(input.locale === undefined ? {} : { locale: input.locale }),
      ...(before === undefined ? {} : { before }),
      limit: input.limit + 1
    });
    for (const job of page) {
      if (editReachAt(access, job.locale).held) items.push(job);
      if (items.length > input.limit) break;
    }
    if (items.length > input.limit || page.length <= input.limit) break;
    const last = page.at(-1)!;
    before = { created_at: last.created_at, id: last.id };
  }
  const shown = items.slice(0, input.limit);
  return {
    items: await toApiJobs(db, shown),
    next_cursor: items.length > input.limit ? encodeCursor(shown.at(-1)!) : null
  };
};

export const getJob = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  id: string
): Promise<TranslationJobDetail> => {
  const job = await requireJob(db, access, workspace, id);
  const failed = await db.translations.listItems(job.id, {
    status: 'failed',
    limit: MAX_FAILED_ITEMS
  });
  return {
    ...(await toApiJob(db, job)),
    failed_items: failed.map(item => ({
      entity_id: item.entity_id,
      attribute_id: item.attribute_id,
      catalog: toApi(item.catalog),
      channel: toApi(item.channel),
      error: item.error
    }))
  };
};

/** Queues asking the service for a job now. */
export const checkJob = async (
  db: DatabaseAdapter,
  access: Access,
  userId: string,
  workspace: string,
  id: string
) => {
  const job = await requireJob(db, access, workspace, id);
  // The AI model is not asked how it is getting on: the job that sends does the translating
  if (job.status !== 'in_progress' || isInlineService(job.service)) {
    throw new ORPCError('CONFLICT', { message: 'The service is not working on the job' });
  }
  await enqueueJob(
    db,
    translationPollJob,
    { workspace, job_id: job.id },
    { workspaceId: workspace, createdBy: userId }
  );
  return toApiJob(db, job);
};

/** Stops a job that is not done; what was returned until then is kept. */
export const cancelJob = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  id: string
) => {
  const job = await requireJob(db, access, workspace, id);
  if (job.status !== 'sending' && job.status !== 'in_progress') {
    throw new ORPCError('CONFLICT', { message: 'The job is done' });
  }
  const found = findTranslationService(job.service);
  if (job.external_id !== null && found?.item.cancel) {
    try {
      await found.item.cancel(job.external_id, {
        config: found.config,
        workspaceId: workspace,
        signal: AbortSignal.timeout(30_000)
      });
    } catch (error) {
      throw new ORPCError('BAD_GATEWAY', {
        message: `The service did not cancel the job: ${error instanceof Error ? error.message : String(error)}`
      });
    }
  }
  if (!(await finishTranslationJob(db, job, job.status, 'cancelled', null))) {
    throw new ORPCError('CONFLICT', { message: 'The job changed meanwhile; try again' });
  }
  return toApiJob(db, (await db.translations.getJob(workspace, id))!);
};

/** Where the latest translation a service returned for a value came from. */
export const translationProvenance = async (
  db: DatabaseAdapter,
  workspace: string,
  input: { entity_id: string; attribute_id: string } & ValueScope
): Promise<TranslationProvenance> => {
  const found = await db.translations.latestReturned(workspace, {
    entity_id: input.entity_id,
    attribute_id: input.attribute_id,
    locale: input.locale,
    catalog: toStored(input.catalog),
    channel: toStored(input.channel)
  });
  if (found === null) {
    throw new ORPCError('NOT_FOUND', { message: 'No translation service returned the value' });
  }
  const { job, item } = found;
  return {
    job_id: job.id,
    job_name: job.name,
    service: job.service,
    service_label: serviceLabel(job.service),
    external_id: job.external_id,
    requested_by: await personOf(db, job.created_by),
    returned_at: item.returned_at!.toISOString(),
    status: item.status as 'applied' | 'submitted',
    change_request_id: item.change_request_id,
    source_locale: job.source_locale,
    source_value: item.source_value,
    details: item.details
  };
};
