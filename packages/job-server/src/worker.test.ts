import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createDatabase } from '@hyllahq/server/db/factory';
import { enqueueJob } from '@hyllahq/server/domain/jobs/enqueueJob';
import type { JobDefinition } from '@hyllahq/server/domain/jobs/jobDefinition';
import { PermanentJobError } from '@hyllahq/server/domain/jobs/jobRetry';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createJobServer, type JobServerOptions } from './worker';

let db: DatabaseAdapter;

beforeEach(async () => {
  db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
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
});
