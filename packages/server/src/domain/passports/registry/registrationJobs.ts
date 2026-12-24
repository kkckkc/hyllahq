import { randomUUID } from 'node:crypto';
import type { RegistrationProblem } from '@hyllahq/api-types/passportRegistry';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../../db/database';
import { enqueueJob } from '../../jobs/enqueueJob';
import type { AnyJobDefinition, JobContext, JobDefinition } from '../../jobs/jobDefinition';
import { PermanentJobError } from '../../jobs/jobRetry';
import type { SystemSchedule } from '../../jobs/scheduling';
import type { ChannelPassportDb } from '../db/passportDatabase';
import type { PassportRegistryDb, RegistrySubmissionDb } from '../db/passportRegistryDatabase';
import { buildEuPassport } from '../euPassportService';
import type { EuSubgroup } from '../euBattery/buildEuBattery';
import { registryGroupOf } from '../euBattery/checkEuBattery';
import { type RegistryClient, RegistryError } from './registryClient';
import {
  cannotRegister,
  clientOf,
  publishedItems,
  queueItems,
  type RegistryConfig,
  registryProblem
} from './registryService';

/** The most items the registry takes in one submission. */
const MAX_ITEMS = 100;
const QUEUE_CHUNK = 200;
/** How often a submission that the registry failed on is sent, the first time included. */
const MAX_SUBMISSION_ATTEMPTS = 3;
/** The waits the registry asks for between looks at a task, in seconds. */
const POLL_WAITS = [1, 1, 2, 3, 5, 8, 13, 21, 34, 55, 60] as const;
/** A submission that nothing has happened to for this long has lost its job. */
const STALLED_MS = 15 * 60_000;
const RECHECK_MS = 24 * 60 * 60_000;

const channelSchema = z.object({ workspace_id: z.string(), channel_code: z.string() });

export const registryQueueJob = {
  type: 'passport.registry-queue',
  payloadSchema: channelSchema.extend({ record_id: z.string().optional() })
};
export const registrySubmitJob = {
  type: 'passport.registry-submit',
  payloadSchema: channelSchema
};
export const registryPollJob = {
  type: 'passport.registry-poll',
  payloadSchema: z.object({ submission_id: z.string() })
};
const SWEEP_JOB_TYPE = 'passport.registry-sweep';

export const registrySweepSchedule: SystemSchedule = {
  name: 'register-battery-passports',
  jobType: SWEEP_JOB_TYPE,
  recurrence: { type: 'interval', minutes: 15 }
};

const enqueueSubmit = (
  db: DatabaseAdapter,
  { workspace_id, channel_code }: Pick<PassportRegistryDb, 'workspace_id' | 'channel_code'>,
  plannedAt = new Date()
) => enqueueJob(db, registrySubmitJob, { workspace_id, channel_code }, { plannedAt });

const enqueuePoll = (db: DatabaseAdapter, submissionId: string, waitSeconds: number) =>
  enqueueJob(
    db,
    registryPollJob,
    { submission_id: submissionId },
    { plannedAt: new Date(Date.now() + waitSeconds * 1000) }
  );

const waitOf = (polls: number) => POLL_WAITS[Math.min(polls, POLL_WAITS.length - 1)]!;

type Ready = { registry: PassportRegistryDb; passport: ChannelPassportDb; publicUrl: string };

/** The registry and passport of a channel when it can register; else why not. */
const loadReady = async (
  db: DatabaseAdapter,
  { workspace_id, channel_code }: z.infer<typeof channelSchema>,
  config: RegistryConfig
): Promise<Ready | { refusal: string }> => {
  const passport = await db.passports.getPassport(workspace_id, channel_code);
  const registry = await db.passportRegistry.getRegistry(workspace_id, channel_code);
  const refusal = cannotRegister(passport, registry, config);
  if (refusal !== null || passport === null || registry === null) {
    return { refusal: refusal ?? 'The channel has no passports' };
  }
  return { passport, registry, publicUrl: config.publicAppUrl! };
};

/**
 * Stops the channel from sending until a connection test succeeds: whatever else it sent would be
 * denied too. What was on its way stays as it is and goes on then.
 */
const pause = (db: DatabaseAdapter, registry: PassportRegistryDb, message: string) =>
  db.core.transaction(async tx => {
    const current = await tx.passportRegistry.getRegistry(
      registry.workspace_id,
      registry.channel_code
    );
    // A new key may have taken over while the request ran
    if (current === null || current.key_id !== registry.key_id) return;
    await tx.passportRegistry.saveRegistry({ ...current, connection_error: message });
  });

/** Queues all of a channel or of one record that is not registered or on its way. */
const createQueueJob = (
  db: DatabaseAdapter,
  config: RegistryConfig
): JobDefinition<z.infer<typeof registryQueueJob.payloadSchema>> => ({
  ...registryQueueJob,
  handler: async context => {
    const ready = await loadReady(db, context.payload, config);
    if ('refusal' in ready) throw new PermanentJobError(ready.refusal);
    const { registry, passport, publicUrl } = ready;
    let after = z.object({ after: z.string() }).safeParse(context.checkpoint).data?.after;
    let queued = 0;
    for (;;) {
      const lots = await db.passportRegistry.listUnregisteredItems(
        registry.workspace_id,
        registry.environment,
        { record_id: context.payload.record_id, retry: true, after, limit: QUEUE_CHUNK }
      );
      const last = lots.at(-1)?.id;
      if (last === undefined) break;
      const published = await publishedItems(db, registry, lots);
      await context.commitChunk(async tx => {
        let changed = 0;
        for (const [recordId, items] of published) {
          changed += await queueItems(tx, registry, passport, publicUrl, recordId, items);
        }
        queued += changed;
        return { checkpoint: { after: last }, done: lots.length, changed };
      });
      after = last;
    }
    await enqueueSubmit(db, registry);
    return { queued };
  }
});

const bodyOf = (group: string, identifiers: readonly string[]) =>
  JSON.stringify({
    productGroup: 'BATTERIES',
    productSubGroup: group,
    submissionItems: identifiers.map(uniqueProductIdentifier => ({
      uniqueProductIdentifier,
      granularity: 'item'
    }))
  });

/** Sends a stored submission. False when the channel was paused. */
const sendSubmission = async (
  db: DatabaseAdapter,
  registry: PassportRegistryDb,
  client: RegistryClient,
  submission: RegistrySubmissionDb
): Promise<boolean> => {
  try {
    const { taskId, waitSeconds } = await client.submit(
      submission.body,
      submission.idempotency_key
    );
    await db.core.transaction(async tx => {
      const moved = await tx.passportRegistry.updateSubmission(
        {
          ...submission,
          status: 'processing',
          task_id: taskId,
          polls: 0,
          updated_at: new Date()
        },
        submission
      );
      if (moved) await enqueuePoll(tx, submission.id, Math.min(waitSeconds ?? waitOf(0), 3600));
    });
    return true;
  } catch (error) {
    if (!(error instanceof RegistryError) || error.kind === 'temporary') throw error;
    if (error.kind === 'access') {
      await pause(db, registry, error.message);
      return false;
    }
    await db.core.transaction(async tx => {
      const now = new Date();
      const done = await tx.passportRegistry.updateSubmission(
        { ...submission, status: 'done', updated_at: now },
        submission
      );
      if (!done) return;
      for (const { id } of await tx.passportRegistry.listSubmissionRegistrations(submission.id)) {
        await tx.passportRegistry.settleRegistration(
          id,
          'submitted',
          { status: 'failed', problems: [registryProblem(error.message)] },
          now
        );
      }
    });
    return true;
  }
};

/** Checks a batch of queued passports and puts those that are ready in submissions, still unsent. */
const prepareBatch = async (
  db: DatabaseAdapter,
  registry: PassportRegistryDb,
  publicUrl: string,
  context: JobContext<unknown>
): Promise<{ checked: number; submissions: RegistrySubmissionDb[] }> => {
  const { workspace_id, channel_code, environment } = registry;
  const queued = await db.passportRegistry.listRegistrations(
    workspace_id,
    channel_code,
    environment,
    { status: 'queued', limit: MAX_ITEMS }
  );
  const problems = new Map<string, RegistrationProblem[]>();
  const groups = new Map<EuSubgroup, { id: string; identifier: string }[]>();
  for (const { id, record_id, item_id } of queued) {
    context.signal.throwIfAborted();
    const passport = await buildEuPassport(db, publicUrl, registry, record_id, item_id);
    if (passport === null) {
      problems.set(id, [{ kind: 'unpublished', field: null, message: '' }]);
    } else if (passport.category === null || passport.problems.length > 0) {
      problems.set(id, passport.problems);
    } else {
      const group = registryGroupOf(passport.category);
      groups.set(group, [...(groups.get(group) ?? []), { id, identifier: passport.identifier }]);
    }
  }

  const submissions: RegistrySubmissionDb[] = [];
  if (queued.length === 0) return { checked: 0, submissions };
  await context.commitChunk(async tx => {
    submissions.length = 0;
    const now = new Date();
    for (const [id, found] of problems) {
      const outcome = { status: 'not_ready' as const, problems: found };
      await tx.passportRegistry.settleRegistration(id, 'queued', outcome, now);
    }
    for (const [group, items] of groups) {
      const id = randomUUID();
      const claimed: string[] = [];
      for (const item of items) {
        // Another run may have taken it since it was read
        if (await tx.passportRegistry.claimRegistration(item.id, id, item.identifier, now)) {
          claimed.push(item.identifier);
        }
      }
      if (claimed.length === 0) continue;
      const submission: RegistrySubmissionDb = {
        id,
        workspace_id,
        channel_code,
        environment,
        idempotency_key: randomUUID(),
        body: bodyOf(group, claimed),
        status: 'sending',
        task_id: null,
        attempt: 1,
        polls: 0,
        created_at: now,
        updated_at: now
      };
      await tx.passportRegistry.createSubmission(submission);
      submissions.push(submission);
    }
    return { checkpoint: null, done: queued.length, failed: problems.size };
  });
  return { checked: queued.length, submissions };
};

/**
 * Checks what is queued and sends it. A submission is stored before it is sent, so that a run that
 * is cut short repeats the same request, which the registry answers with the same task.
 */
const createSubmitJob = (
  db: DatabaseAdapter,
  config: RegistryConfig
): JobDefinition<z.infer<typeof registrySubmitJob.payloadSchema>> => ({
  ...registrySubmitJob,
  handler: async context => {
    const ready = await loadReady(db, context.payload, config);
    if ('refusal' in ready) return { skipped: ready.refusal };
    const { registry, publicUrl } = ready;
    let client: RegistryClient;
    try {
      client = clientOf(registry, config, { signal: context.signal });
    } catch (error) {
      if (!(error instanceof RegistryError)) throw error;
      await pause(db, registry, error.message);
      return { paused: true };
    }
    let checked = 0;
    let submissions = (
      await db.passportRegistry.listOpenSubmissions(registry.workspace_id, registry.channel_code)
    ).filter(({ status }) => status === 'sending');
    for (;;) {
      for (const submission of submissions) {
        if (!(await sendSubmission(db, registry, client, submission))) {
          return { checked, paused: true };
        }
      }
      const batch = await prepareBatch(db, registry, publicUrl, context);
      if (batch.checked === 0) return { checked };
      checked += batch.checked;
      submissions = batch.submissions;
    }
  }
});

/** What becomes of each registration of a submission that the registry is done with. */
type Settled = Map<string, { registrationId: string | null } | { problems: string[] } | 'again'>;

const settleSubmission = (
  db: DatabaseAdapter,
  submission: RegistrySubmissionDb,
  settled: Settled
) =>
  db.core.transaction(async tx => {
    const now = new Date();
    const done = await tx.passportRegistry.updateSubmission(
      { ...submission, status: 'done', updated_at: now },
      submission
    );
    // Another run was first
    if (!done) return;
    for (const [id, outcome] of settled) {
      await tx.passportRegistry.settleRegistration(
        id,
        'submitted',
        outcome === 'again'
          ? { status: 'queued' }
          : 'problems' in outcome
            ? { status: 'failed', problems: outcome.problems.map(registryProblem) }
            : {
                status: 'registered',
                registration_id: outcome.registrationId,
                submission_id: submission.id,
                registered_at: now
              },
        now
      );
    }
    if ([...settled.values()].includes('again')) await enqueueSubmit(tx, submission);
  });

/**
 * The registry failed on the submission itself. Some may have been registered all the same, so
 * those are looked up, and the rest is sent again with a new key.
 */
const recoverSubmission = async (
  db: DatabaseAdapter,
  client: RegistryClient,
  submission: RegistrySubmissionDb
) => {
  const registrations = await db.passportRegistry.listSubmissionRegistrations(submission.id);
  const found = new Map<string, string>();
  for (const { id, identifier } of registrations) {
    const registrationId = await client.findRegistration(identifier);
    if (registrationId !== null) found.set(id, registrationId);
  }
  const rest = registrations.filter(({ id }) => !found.has(id));
  if (rest.length === 0 || submission.attempt >= MAX_SUBMISSION_ATTEMPTS) {
    return settleSubmission(
      db,
      submission,
      new Map(
        registrations.map(({ id }) => [
          id,
          found.has(id)
            ? { registrationId: found.get(id)! }
            : { problems: ['The EU registry failed to process it. Register it again later'] }
        ])
      )
    );
  }
  const { productSubGroup } = JSON.parse(submission.body) as { productSubGroup: string };
  await db.core.transaction(async tx => {
    const now = new Date();
    const moved = await tx.passportRegistry.updateSubmission(
      {
        ...submission,
        idempotency_key: randomUUID(),
        body: bodyOf(
          productSubGroup,
          rest.map(({ identifier }) => identifier)
        ),
        status: 'sending',
        task_id: null,
        attempt: submission.attempt + 1,
        polls: 0,
        updated_at: now
      },
      submission
    );
    if (!moved) return;
    for (const [id, registration_id] of found) {
      const outcome = { status: 'registered' as const, registration_id, registered_at: now };
      await tx.passportRegistry.settleRegistration(id, 'submitted', outcome, now);
    }
    await enqueueSubmit(tx, submission, new Date(now.getTime() + submission.attempt * 60_000));
  });
};

/** The outcome of each registration when the registry has refused or accepted the submission. */
const outcomesOf = async (
  db: DatabaseAdapter,
  client: RegistryClient,
  submission: RegistrySubmissionDb,
  refusal: string | null
): Promise<Settled> => {
  const registrations = await db.passportRegistry.listSubmissionRegistrations(submission.id);
  const items = new Map(
    (await client.listTaskItems(submission.task_id!)).map(item => [item.identifier, item])
  );
  const settled: Settled = new Map();
  if (refusal === null) {
    for (const { id, identifier } of registrations) {
      const registrationId =
        items.get(identifier)?.registrationId ?? (await client.findRegistration(identifier));
      settled.set(id, { registrationId });
    }
    return settled;
  }
  // One item that is refused keeps all the others from being registered; they go again without it
  const refused = registrations.filter(
    ({ identifier }) => items.get(identifier)?.compliant === false
  );
  for (const { id, identifier } of registrations) {
    const item = items.get(identifier);
    if (refused.length === 0) settled.set(id, { problems: [refusal] });
    else if (item?.compliant !== false) settled.set(id, 'again');
    else {
      const registrationId = await client.findRegistration(identifier);
      settled.set(
        id,
        registrationId === null
          ? { problems: item.messages.length > 0 ? item.messages : [refusal] }
          : { registrationId }
      );
    }
  }
  return settled;
};

/** Looks at the task of one submission, and plans the next look while the registry works on it. */
const createPollJob = (
  db: DatabaseAdapter,
  config: RegistryConfig
): JobDefinition<z.infer<typeof registryPollJob.payloadSchema>> => ({
  ...registryPollJob,
  handler: async context => {
    const submission = await db.passportRegistry.getSubmission(context.payload.submission_id);
    if (submission?.status !== 'processing' || submission.task_id === null) return null;
    const registry = await db.passportRegistry.getRegistry(
      submission.workspace_id,
      submission.channel_code
    );
    // The sweep goes on with it once the channel is connected again
    if (registry === null || registry.connection_error !== null) return { paused: true };
    try {
      const client = clientOf(registry, config, { signal: context.signal });
      const task = await client.getTask(submission.task_id);
      if (task.state === 'processing') {
        await db.core.transaction(async tx => {
          const next = { ...submission, polls: submission.polls + 1, updated_at: new Date() };
          if (await tx.passportRegistry.updateSubmission(next, submission)) {
            await enqueuePoll(tx, submission.id, waitOf(next.polls));
          }
        });
      } else if (task.state === 'error') {
        await recoverSubmission(db, client, submission);
      } else {
        const refusal = task.state === 'refused' ? task.message : null;
        await settleSubmission(db, submission, await outcomesOf(db, client, submission, refusal));
      }
      return { state: task.state };
    } catch (error) {
      if (!(error instanceof RegistryError) || error.kind !== 'access') throw error;
      await pause(db, registry, error.message);
      return { paused: true };
    }
  }
});

/**
 * Queues batteries added since a channel was set to register by itself, looks again at passports
 * that were not ready, and picks up what a stopped run left.
 */
const createSweepJob = (db: DatabaseAdapter, config: RegistryConfig): JobDefinition => ({
  type: SWEEP_JOB_TYPE,
  payloadSchema: z.object({}),
  handler: async context => {
    let queued = 0;
    for (const { workspace_id, channel_code } of await db.passportRegistry.listRegistries()) {
      const ready = await loadReady(db, { workspace_id, channel_code }, config);
      if ('refusal' in ready) continue;
      const { registry, passport, publicUrl } = ready;
      const { environment, auto_since } = registry;
      let after: string | undefined;
      while (auto_since !== null) {
        const lots = await db.passportRegistry.listUnregisteredItems(workspace_id, environment, {
          since: auto_since,
          retry: false,
          after,
          limit: QUEUE_CHUNK
        });
        after = lots.at(-1)?.id;
        if (after === undefined) break;
        const published = await publishedItems(db, registry, lots);
        await context.commitChunk(async tx => {
          let changed = 0;
          for (const [recordId, items] of published) {
            changed += await queueItems(tx, registry, passport, publicUrl, recordId, items);
          }
          queued += changed;
          return { checkpoint: null, done: lots.length, changed };
        });
      }
      const now = new Date();
      await context.commitChunk(async tx => {
        const changed = await tx.passportRegistry.requeueNotReady(
          workspace_id,
          channel_code,
          environment,
          new Date(now.getTime() - RECHECK_MS),
          now
        );
        queued += changed;
        const stalled = (
          await tx.passportRegistry.listOpenSubmissions(workspace_id, channel_code)
        ).filter(({ updated_at }) => updated_at.getTime() < now.getTime() - STALLED_MS);
        for (const submission of stalled) {
          if (submission.status === 'processing') await enqueuePoll(tx, submission.id, 0);
        }
        const counts = await tx.passportRegistry.countRegistrations(
          workspace_id,
          channel_code,
          environment
        );
        if (counts.queued > 0 || stalled.some(({ status }) => status === 'sending')) {
          await enqueueSubmit(tx, registry);
        }
        return { checkpoint: null, done: changed, changed };
      });
    }
    return { queued };
  }
});

/** Picks up what waited while a channel was not connected. */
export const resumeRegistrations = async (db: DatabaseAdapter, registry: PassportRegistryDb) => {
  const open = await db.passportRegistry.listOpenSubmissions(
    registry.workspace_id,
    registry.channel_code
  );
  for (const { id, status } of open) if (status === 'processing') await enqueuePoll(db, id, 0);
  await enqueueSubmit(db, registry);
};

export const createRegistryJobs = (
  db: DatabaseAdapter,
  config: RegistryConfig
): AnyJobDefinition[] => [
  createQueueJob(db, config),
  createSubmitJob(db, config),
  createPollJob(db, config),
  createSweepJob(db, config)
];
