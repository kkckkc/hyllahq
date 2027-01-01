import { notifyJobFailed } from '@hyllahq/server/domain/notifications/jobFailedNotification';
import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import type { JobRunDb, JobRunSettlement } from '@hyllahq/server/domain/jobs/db/jobsDatabase';
import {
  type AnyJobDefinition,
  type JobChunk,
  LeaseLostError
} from '@hyllahq/server/domain/jobs/jobDefinition';
import {
  CancelledJobError,
  ContinueJobError,
  PermanentJobError,
  retryDelayMs
} from '@hyllahq/server/domain/jobs/jobRetry';
import {
  materializeDueSchedules,
  recoverExpiredRuns
} from '@hyllahq/server/domain/jobs/scheduling';
import { createLogger } from '@hyllahq/server/utils/logger';

const logger = createLogger('job-server');

const MAX_POLL_BACKOFF_MS = 60_000;

export type JobServerOptions = {
  db: DatabaseAdapter;
  definitions: AnyJobDefinition[];
  id: string;
  name: string;
  maxConcurrency: number;
  pollIntervalMs: number;
  leaseDurationMs: number;
  heartbeatIntervalMs: number;
  pingIntervalMs: number;
  jobTimeoutMs: number;
  shutdownTimeoutMs: number;
  now?: () => Date;
};

const errorMessage = (error: unknown) =>
  (error instanceof Error ? error.message : String(error))
    // URLs can carry credentials
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[redacted-url]')
    .slice(0, 2_000);

/** Resolves after the delay, or as soon as the signal aborts. */
const delay = (ms: number, signal: AbortSignal) =>
  new Promise<void>(resolve => {
    if (signal.aborted) return resolve();
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish);
  });

export const createJobServer = (options: JobServerOptions) => {
  const { db } = options;
  const now = options.now ?? (() => new Date());
  const definitions = new Map(options.definitions.map(definition => [definition.type, definition]));
  const instanceId = randomUUID();
  const shutdown = new AbortController();
  const running = new Set<Promise<void>>();
  let loop: Promise<void> | null = null;
  let stopping: Promise<void> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | undefined;

  const execute = async (run: JobRunDb, leaseToken: string) => {
    const label = `${run.job_type} run ${run.id}`;
    const abort = new AbortController();
    // Set when the handler is no longer waited for
    let givenUp: 'timeout' | 'lease lost' | 'cancelled' | null = null;
    const abandoned = Promise.withResolvers<void>();
    const giveUp = (reason: 'timeout' | 'lease lost' | 'cancelled') => {
      givenUp ??= reason;
      abort.abort(new Error(reason));
      abandoned.resolve();
    };
    const onShutdown = () => abort.abort(new Error('job server is shutting down'));
    shutdown.signal.addEventListener('abort', onShutdown);
    if (shutdown.signal.aborted) onShutdown();

    let heartbeatFailures = 0;
    const heartbeat = setInterval(async () => {
      try {
        const at = now();
        const extended = await db.core.transaction(tx =>
          tx.jobs.extendLease(
            run.id,
            leaseToken,
            at,
            new Date(at.getTime() + options.leaseDurationMs)
          )
        );
        heartbeatFailures = 0;
        if (!extended) giveUp('lease lost');
        else if (await db.jobs.isCancelRequested(run.id)) giveUp('cancelled');
      } catch (error) {
        logger.error(`Heartbeat failed for ${label}`, error);
        if (++heartbeatFailures >= 2) giveUp('lease lost');
      }
    }, options.heartbeatIntervalMs);
    const timeout = setTimeout(() => giveUp('timeout'), options.jobTimeoutMs);

    const settle = async (settlement: JobRunSettlement) => {
      const settled = await db.core.transaction(tx =>
        tx.jobs.settleRun(run.id, leaseToken, now(), settlement)
      );
      if (!settled) logger.warn(`Lost the lease before recording ${label}`);
    };

    const fail = async (error: unknown) => {
      const retry = !(error instanceof PermanentJobError) && run.attempt_count < run.max_attempts;
      logger.error(`Failed ${label}${retry ? ', will retry' : ''}`, error);
      await settle({
        status: retry ? 'queued' : 'failed',
        planned_at: retry ? new Date(now().getTime() + retryDelayMs(run.attempt_count)) : undefined,
        error: errorMessage(error)
      });
      if (retry) return;
      try {
        await notifyJobFailed(db, run);
      } catch (hookError) {
        logger.error(`Could not notify of the failure of ${label}`, hookError);
      }
      try {
        await definitions.get(run.job_type)?.onFailed?.(run);
      } catch (hookError) {
        logger.error(`Could not report the failure of ${label}`, hookError);
      }
    };

    const requeue = () => settle({ status: 'queued', refundAttempt: true });

    let checkpoint: unknown = run.checkpoint ?? null;
    const commitChunk = async (work: (tx: DatabaseAdapter) => Promise<JobChunk>) => {
      if (abort.signal.aborted) throw abort.signal.reason;
      await db.core.transaction(async tx => {
        const chunk = await work(tx);
        const saved = await tx.jobs.saveProgress(
          run.id,
          leaseToken,
          now(),
          {
            done: chunk.done,
            changed: chunk.changed ?? 0,
            failed: chunk.failed ?? 0,
            unchanged: chunk.unchanged ?? 0,
            proposed: chunk.proposed ?? 0,
            ...(chunk.total === undefined ? {} : { total: chunk.total }),
            checkpoint: chunk.checkpoint
          },
          chunk.errors ?? []
        );
        // Rolls the chunk back: the run is someone else's now
        if (!saved) throw new LeaseLostError();
        checkpoint = chunk.checkpoint;
      });
    };

    try {
      if (shutdown.signal.aborted) return await requeue();
      if (run.cancel_requested_at !== null) {
        return await settle({ status: 'cancelled', error: 'Cancelled' });
      }

      const definition = definitions.get(run.job_type)!;
      const handle = async () => {
        const payload = definition.payloadSchema.safeParse(run.payload);
        if (!payload.success) throw new PermanentJobError(`Invalid payload: ${payload.error}`);
        return definition.handler({
          runId: run.id,
          payload: payload.data,
          attempt: run.attempt_count,
          signal: abort.signal,
          workspaceId: run.workspace_id,
          createdBy: run.created_by,
          get checkpoint() {
            return checkpoint;
          },
          commitChunk
        });
      };
      const outcome = await Promise.race([
        handle().then(
          result => ({ ok: true as const, result }),
          (error: unknown) => ({ ok: false as const, error })
        ),
        abandoned.promise
      ]);

      if (givenUp === 'lease lost') {
        logger.warn(`Lost the lease for ${label}; leaving it to lease recovery`);
      } else if (
        givenUp === 'cancelled' ||
        (outcome && !outcome.ok && outcome.error instanceof CancelledJobError)
      ) {
        await settle({ status: 'cancelled', error: 'Cancelled' });
        logger.info(`Cancelled ${label}`);
      } else if (givenUp === 'timeout' || !outcome) {
        await fail(new Error(`Timed out after ${options.jobTimeoutMs}ms`));
      } else if (outcome.ok) {
        await settle({ status: 'succeeded', result: outcome.result ?? null });
        logger.info(`Completed ${label}`);
      } else if (shutdown.signal.aborted) {
        await requeue();
      } else if (outcome.error instanceof ContinueJobError) {
        // It is not a failure, so it takes none of the attempts
        await requeue();
        logger.info(`Will go on with ${label}`);
      } else {
        await fail(outcome.error);
      }
    } finally {
      clearInterval(heartbeat);
      clearTimeout(timeout);
      shutdown.signal.removeEventListener('abort', onShutdown);
    }
  };

  const claimAvailable = async () => {
    while (!shutdown.signal.aborted && running.size < options.maxConcurrency) {
      const leaseToken = randomUUID();
      const at = now();
      const run = await db.core.transaction(tx =>
        tx.jobs.claimRun({
          jobTypes: [...definitions.keys()],
          workerId: options.id,
          leaseToken,
          now: at,
          leaseExpiresAt: new Date(at.getTime() + options.leaseDurationMs)
        })
      );
      if (!run) return;

      logger.info(`Picked up ${run.job_type} run ${run.id}`);
      const execution: Promise<void> = execute(run, leaseToken)
        // The run stays leased until recovery picks it up
        .catch(error => logger.error(`Could not record run ${run.id}`, error))
        .finally(() => running.delete(execution));
      running.add(execution);
    }
  };

  /** One pass of the poll loop. */
  const poll = async () => {
    const recovered = await recoverExpiredRuns(db, now());
    if (recovered > 0) logger.warn(`Recovered ${recovered} expired lease(s)`);
    await materializeDueSchedules(db, now());
    await claimAvailable();
  };

  const runLoop = async () => {
    let failures = 0;
    while (!shutdown.signal.aborted) {
      try {
        await poll();
        failures = 0;
      } catch (error) {
        failures++;
        logger.error(`Polling failed ${failures} time(s) in a row`, error);
      }
      await delay(
        Math.min(options.pollIntervalMs * 2 ** failures, MAX_POLL_BACKOFF_MS),
        shutdown.signal
      );
    }
  };

  const register = () =>
    db.core.transaction(tx =>
      tx.jobs.registerServer({
        id: options.id,
        name: options.name,
        instance_id: instanceId,
        status: 'available',
        last_seen_at: now()
      })
    );

  const setStatus = (status: 'available' | 'unavailable') =>
    db.core.transaction(tx => tx.jobs.updateServerStatus(options.id, instanceId, status, now()));

  const idle = async () => {
    await Promise.all(running);
  };

  return {
    poll,
    /** Resolves when no run is executing. */
    idle,
    /** Resolves once the server is stopped. */
    start: () => {
      loop ??= (async () => {
        await register();
        pingTimer = setInterval(() => {
          setStatus('available').catch(error => logger.error('Status ping failed', error));
        }, options.pingIntervalMs);
        await runLoop();
      })();
      return loop;
    },
    /** Aborts running jobs and waits for them, up to the shutdown timeout. */
    stop: () => {
      stopping ??= (async () => {
        shutdown.abort();
        clearInterval(pingTimer);
        const deadline = new AbortController();
        const finished = (async () => {
          await loop;
          await idle();
          await setStatus('unavailable');
        })().catch(error => logger.error('Shutdown failed', error));
        await Promise.race([
          finished.then(() => deadline.abort()),
          delay(options.shutdownTimeoutMs, deadline.signal)
        ]);
        if (running.size > 0) {
          logger.warn(`Leaving ${running.size} run(s) to be recovered when their leases expire`);
        }
      })();
      return stopping;
    }
  };
};
