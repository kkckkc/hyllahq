import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import { enqueueJob } from '@hyllahq/server/domain/jobs/enqueueJob';
import type { JobDefinition } from '@hyllahq/server/domain/jobs/jobDefinition';
import { ContinueJobError, PermanentJobError } from '@hyllahq/server/domain/jobs/jobRetry';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createJobServer, type JobServerOptions } from './worker';

let db: DatabaseAdapter;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(() => db.core.close());

type Handler = JobDefinition<Record<string, unknown>>['handler'];

const setup = async (handler: Handler, options: Partial<JobServerOptions> = {}) => {
  const definition: JobDefinition<Record<string, unknown>> = {
    type: 'test',
    payloadSchema: z.record(z.string(), z.unknown()),
    handler
  };
  const server = createJobServer({
    db,
    definitions: [definition],
    id: 'worker',
    name: 'Worker',
    maxConcurrency: 2,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 10,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000,
    ...options
  });
  const { id } = await enqueueJob(db, definition, { n: 1 });
  return { server, run: async () => (await db.jobs.getRun(id))! };
};

const untilAborted: Handler = ({ signal }) =>
  new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
  });

describe('job server', () => {
  it('runs a job and stores its result', async () => {
    const { server, run } = await setup(async ({ payload }) => ({ got: payload['n'] }));

    await server.poll();
    await server.idle();

    expect(await run()).toMatchObject({
      status: 'succeeded',
      result: { got: 1 },
      attempt_count: 1
    });
  });

  it('schedules a retry after an error', async () => {
    const { server, run } = await setup(async () => {
      throw new Error('cannot reach https://user:secret@example.com');
    });

    await server.poll();
    await server.idle();

    const result = await run();
    expect(result).toMatchObject({ status: 'queued', error: 'cannot reach [redacted-url]' });
    expect(result.planned_at.getTime()).toBeGreaterThan(Date.now() + 50_000);
  });

  it('goes on at once with a job that has more to do, without using an attempt', async () => {
    let parts = 0;
    const { server, run } = await setup(async () => {
      if (++parts < 5) throw new ContinueJobError('There is more');
      return { parts };
    });

    await server.poll();
    await server.idle();
    expect(await run()).toMatchObject({ status: 'queued', attempt_count: 0 });
    for (let pass = 0; pass < 4; pass++) {
      await server.poll();
      await server.idle();
    }

    expect(await run()).toMatchObject({
      status: 'succeeded',
      attempt_count: 1,
      result: { parts: 5 }
    });
  });

  it('does not retry a permanent error', async () => {
    const { server, run } = await setup(async () => {
      throw new PermanentJobError('bad input');
    });

    await server.poll();
    await server.idle();

    expect(await run()).toMatchObject({ status: 'failed', error: 'bad input' });
  });

  it('gives up on a job that ignores its timeout', async () => {
    const { server, run } = await setup(() => new Promise(() => {}), { jobTimeoutMs: 20 });

    await server.poll();
    await server.idle();

    expect(await run()).toMatchObject({ status: 'queued', error: 'Timed out after 20ms' });
  });

  it('aborts a job whose lease was lost, without recording it', async () => {
    // Relative to the real clock, which is what the job was enqueued by
    let skewMs = 0;
    let aborted = false;
    const { server, run } = await setup(
      context => {
        context.signal.addEventListener('abort', () => {
          aborted = true;
        });
        skewMs = 120_000;
        return untilAborted(context);
      },
      { now: () => new Date(Date.now() + skewMs) }
    );

    await server.poll();
    await server.idle();

    expect(aborted).toBe(true);
    expect(await run()).toMatchObject({ status: 'running' });
  });

  it('requeues an interrupted job on shutdown without using an attempt', async () => {
    const { server, run } = await setup(untilAborted);
    const started = server.start();
    await vi.waitFor(async () => expect((await run()).status).toBe('running'));

    await server.stop();
    await started;

    expect(await run()).toMatchObject({ status: 'queued', attempt_count: 0 });
    expect(await db.jobs.listServers()).toMatchObject([{ status: 'unavailable' }]);
  });

  it('saves chunks with their progress and resumes a failed run from its checkpoint', async () => {
    const processed: number[] = [];
    const { server, run } = await setup(async context => {
      let next = (context.checkpoint as { next: number } | null)?.next ?? 1;
      while (next <= 6) {
        const first = next;
        await context.commitChunk(async () => {
          processed.push(first, first + 1);
          return {
            done: 2,
            changed: 1,
            failed: first === 3 ? 1 : 0,
            total: 6,
            checkpoint: { next: first + 2 },
            errors:
              first === 3
                ? [
                    {
                      record_ref: 'row 4',
                      record_key: null,
                      entity_id: null,
                      field: null,
                      code: 'invalid',
                      message: 'Bad'
                    }
                  ]
                : []
          };
        });
        next = first + 2;
        // The first attempt stops after two chunks
        if (context.attempt === 1 && next === 5) throw new PermanentJobError('storage lost');
      }
      return { finished: true };
    });

    await server.poll();
    await server.idle();
    const failed = await run();
    expect(failed).toMatchObject({
      status: 'failed',
      error: 'storage lost',
      progress_done: 4,
      checkpoint: { next: 5 }
    });

    expect(await db.core.transaction(tx => tx.jobs.resumeRun(failed.id, new Date()))).toBe(true);
    await server.poll();
    await server.idle();

    expect(processed).toEqual([1, 2, 3, 4, 5, 6]);
    expect(await run()).toMatchObject({
      status: 'succeeded',
      result: { finished: true },
      attempt_count: 2,
      progress_total: 6,
      progress_done: 6,
      progress_changed: 3,
      progress_failed: 1
    });
    expect(await db.jobs.listRecordErrors(failed.id, 0, 10)).toMatchObject([
      { seq: 1, record_ref: 'row 4', message: 'Bad' }
    ]);
  });

  it('stops a running job a user cancels', async () => {
    let aborted = false;
    const { server, run } = await setup(context => {
      context.signal.addEventListener('abort', () => {
        aborted = true;
      });
      return untilAborted(context);
    });

    await server.poll();
    await vi.waitFor(async () => expect((await run()).status).toBe('running'));
    await db.core.transaction(async tx => tx.jobs.requestCancel((await run()).id, new Date()));
    await server.idle();

    expect(aborted).toBe(true);
    expect(await run()).toMatchObject({ status: 'cancelled', error: 'Cancelled' });
  });

  it('refuses a chunk once the job is aborted', async () => {
    let refused: unknown;
    const { server, run } = await setup(async context => {
      await db.core.transaction(async tx => tx.jobs.requestCancel(context.runId, new Date()));
      await new Promise(resolve => context.signal.addEventListener('abort', resolve));
      try {
        await context.commitChunk(async () => ({ done: 1, checkpoint: null }));
      } catch (error) {
        refused = error;
      }
      return null;
    });

    await server.poll();
    await server.idle();

    expect(refused).toBeDefined();
    expect(await run()).toMatchObject({ status: 'cancelled', progress_done: 0 });
  });
});
