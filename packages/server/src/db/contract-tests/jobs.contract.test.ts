import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { JobRunDbCreate } from '../../domain/jobs/db/jobsDatabase';
import {
  ensureSystemSchedules,
  materializeDueSchedules,
  recoverExpiredRuns,
  setScheduleEnabled,
  triggerSchedule
} from '../../domain/jobs/scheduling';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');
const later = (ms: number) => new Date(now.getTime() + ms);

const newRun = (overrides: Partial<JobRunDbCreate> = {}): JobRunDbCreate => ({
  id: randomUUID(),
  schedule_id: null,
  job_type: 'test',
  payload: { nested: { n: 1 } },
  priority: 5,
  planned_at: now,
  created_at: now,
  max_attempts: 2,
  dedupe_key: null,
  ...overrides
});

const schedule = {
  name: 'hourly',
  jobType: 'test',
  recurrence: { type: 'interval' as const, minutes: 60 }
};

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`jobs repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });

    afterEach(() => dispose());

    const createRun = async (overrides: Partial<JobRunDbCreate> = {}) => {
      const run = newRun(overrides);
      await db.core.transaction(tx => tx.jobs.createRun(run));
      return run;
    };

    const claim = (leaseToken: string = randomUUID(), at = now) =>
      db.core.transaction(tx =>
        tx.jobs.claimRun({
          jobTypes: ['test'],
          workerId: 'worker',
          leaseToken,
          now: at,
          leaseExpiresAt: new Date(at.getTime() + 1_000)
        })
      );

    it('stores runs', async () => {
      const input = await createRun();

      expect(await db.jobs.getRun(input.id)).toEqual({
        ...input,
        status: 'queued',
        started_at: null,
        completed_at: null,
        attempt_count: 0,
        worker_id: null,
        lease_token: null,
        lease_expires_at: null,
        result: null,
        error: null,
        workspace_id: null,
        created_by: null,
        progress_total: null,
        progress_done: 0,
        progress_changed: 0,
        progress_failed: 0,
        progress_unchanged: 0,
        progress_proposed: 0,
        checkpoint: null,
        cancel_requested_at: null
      });
    });

    it('can read and lock a run until its transaction ends', async () => {
      const { id } = await createRun();

      await db.core.transaction(async tx => {
        expect(await tx.jobs.getRunForUpdate('missing')).toBeNull();
        expect(await tx.jobs.getRunForUpdate(id)).toMatchObject({ id, status: 'queued' });
        if (driver === 'postgres') expect(await claim()).toBeNull();
      });

      expect((await claim())?.id).toBe(id);
    });

    it('gives each run to one claimant', async () => {
      for (let i = 0; i < 5; i++) await createRun();

      const claimed = await Promise.all(Array.from({ length: 12 }, () => claim()));

      const ids = claimed.filter(run => run !== null).map(run => run.id);
      expect(ids).toHaveLength(5);
      expect(new Set(ids).size).toBe(5);
    });

    it('claims due runs of known types in priority order', async () => {
      await createRun({ job_type: 'unknown', priority: 1 });
      await createRun({ planned_at: later(1), priority: 1 });
      const normal = await createRun();
      const urgent = await createRun({ priority: 2 });

      expect((await claim())?.id).toBe(urgent.id);
      expect((await claim())?.id).toBe(normal.id);
      expect(await claim()).toBeNull();
    });

    it('only lets the current lease holder settle or extend a run', async () => {
      const { id } = await createRun();
      await claim('token');
      const settle = (token: string, at: Date) =>
        db.core.transaction(tx =>
          tx.jobs.settleRun(id, token, at, {
            status: 'succeeded',
            result: { ok: true }
          })
        );

      expect(await settle('other', now)).toBe(false);
      expect(await settle('token', later(1_000))).toBe(false);
      expect(await db.jobs.extendLease(id, 'token', later(500), later(5_000))).toBe(true);
      expect(await settle('token', later(1_000))).toBe(true);
      expect(await db.jobs.getRun(id)).toMatchObject({
        status: 'succeeded',
        result: { ok: true },
        lease_token: null
      });
    });

    it('recovers expired leases until attempts run out', async () => {
      const { id } = await createRun();
      await claim();

      expect(await recoverExpiredRuns(db, later(500))).toBe(0);
      expect(await recoverExpiredRuns(db, later(1_000))).toBe(1);
      expect(await db.jobs.getRun(id)).toMatchObject({
        status: 'queued',
        planned_at: later(61_000)
      });

      await claim(randomUUID(), later(61_000));
      await recoverExpiredRuns(db, later(62_000));
      expect(await db.jobs.getRun(id)).toMatchObject({
        status: 'failed',
        attempt_count: 2,
        error: 'Worker lease expired'
      });
    });

    it('ignores a second run with the same dedupe key', async () => {
      await createRun({ dedupe_key: 'a' });

      expect(await db.jobs.createRun(newRun({ dedupe_key: 'a' }))).toBe(false);
      expect(await db.jobs.createRun(newRun({ dedupe_key: 'a', job_type: 'other' }))).toBe(true);
    });

    it('makes one run for missed occurrences and never overlaps a schedule', async () => {
      await ensureSystemSchedules(db, [schedule], now);

      expect(await materializeDueSchedules(db, later(5 * 3_600_000))).toBe(1);
      expect(await materializeDueSchedules(db, later(7 * 3_600_000))).toBe(0);
      expect((await db.jobs.listRuns({ limit: 10, offset: 0 })).total).toBe(1);
      expect((await db.jobs.listSchedules())[0]?.next_occurrence_at).toEqual(later(8 * 3_600_000));
    });

    it('keeps the enabled flag when schedules are defined again', async () => {
      await ensureSystemSchedules(db, [schedule], now);
      const { id } = (await db.jobs.listSchedules())[0]!;
      await setScheduleEnabled(db, id, false, now);

      await ensureSystemSchedules(db, [{ ...schedule, priority: 1 }], later(1));

      expect(await db.jobs.getSchedule(id)).toMatchObject({
        enabled: false,
        priority: 1,
        next_occurrence_at: later(3_600_000)
      });
      expect(await materializeDueSchedules(db, later(3_600_000))).toBe(0);
    });

    it('deletes a schedule', async () => {
      await ensureSystemSchedules(db, [schedule], now);
      const { id } = (await db.jobs.listSchedules())[0]!;

      expect(await db.jobs.deleteSchedule(id)).toBe(true);
      expect(await db.jobs.deleteSchedule(id)).toBe(false);
      expect(await db.jobs.getSchedule(id)).toBeNull();
    });

    it('triggers a schedule once while its run is unfinished', async () => {
      await ensureSystemSchedules(db, [schedule], now);
      const { id } = (await db.jobs.listSchedules())[0]!;

      const first = await triggerSchedule(db, id, now);
      const second = await triggerSchedule(db, id, later(1));

      expect(second?.id).toBe(first?.id);
    });

    it('cancels queued runs and purges finished ones', async () => {
      const cancelled = await createRun();
      const queued = await createRun();

      expect(await db.jobs.cancelQueuedRun(cancelled.id, now)).toBe(true);
      expect(await db.jobs.cancelQueuedRun(cancelled.id, now)).toBe(false);
      expect(await db.jobs.deleteFinishedRunsBefore(later(1))).toBe(1);
      const { items } = await db.jobs.listRuns({
        status: 'queued',
        limit: 10,
        offset: 0
      });
      expect(items.map(run => run.id)).toEqual([queued.id]);
    });

    const error = (ref: string) => ({
      record_ref: ref,
      record_key: 'SKU-1',
      entity_id: null,
      field: 'name:en:*',
      code: 'invalid_value',
      message: 'Expected text'
    });

    it('saves progress, checkpoint and record errors only for the lease holder', async () => {
      const { id } = await createRun();
      await claim('token');
      const save = (
        token: string,
        update: Parameters<typeof db.jobs.saveProgress>[3],
        errors = []
      ) => db.core.transaction(tx => tx.jobs.saveProgress(id, token, later(10), update, errors));

      expect(
        await save('token', {
          done: 0,
          changed: 0,
          failed: 0,
          unchanged: 0,
          proposed: 0,
          total: 10,
          checkpoint: { row: 1 }
        })
      ).toBe(true);
      expect(
        await db.core.transaction(tx =>
          tx.jobs.saveProgress(
            id,
            'token',
            later(20),
            {
              done: 4,
              changed: 3,
              failed: 1,
              unchanged: 0,
              proposed: 0,
              checkpoint: { row: 5 }
            },
            [error('row 3'), error('row 4')]
          )
        )
      ).toBe(true);
      expect(
        await save('other', {
          done: 1,
          changed: 1,
          failed: 0,
          unchanged: 0,
          proposed: 0,
          checkpoint: { row: 9 }
        })
      ).toBe(false);
      await db.core.transaction(tx =>
        tx.jobs.saveProgress(
          id,
          'token',
          later(30),
          {
            done: 1,
            changed: 0,
            failed: 1,
            unchanged: 2,
            proposed: 1,
            checkpoint: { row: 6 }
          },
          [error('row 6')]
        )
      );

      expect(await db.jobs.getRun(id)).toMatchObject({
        progress_total: 10,
        progress_done: 5,
        progress_changed: 3,
        progress_failed: 2,
        progress_unchanged: 2,
        progress_proposed: 1,
        checkpoint: { row: 6 }
      });
      const errors = await db.jobs.listRecordErrors(id, 0, 10);
      expect(errors.map(e => [e.seq, e.record_ref])).toEqual([
        [1, 'row 3'],
        [2, 'row 4'],
        [3, 'row 6']
      ]);
      expect(errors[0]).toMatchObject({ ...error('row 3'), run_id: id });
      expect((await db.jobs.listRecordErrors(id, 1, 1)).map(e => e.seq)).toEqual([2]);
    });

    it('cancels queued runs at once and asks running ones to stop', async () => {
      const queued = await createRun({ priority: 9 });
      const running = await createRun();
      await claim('token');

      expect(await db.jobs.requestCancel(queued.id, now)).toBe(true);
      expect(await db.jobs.getRun(queued.id)).toMatchObject({
        status: 'cancelled'
      });
      expect(await db.jobs.isCancelRequested(running.id)).toBe(false);
      expect(await db.jobs.requestCancel(running.id, now)).toBe(true);
      expect(await db.jobs.isCancelRequested(running.id)).toBe(true);
      expect(await db.jobs.getRun(running.id)).toMatchObject({
        status: 'running'
      });
      expect(await db.jobs.requestCancel(queued.id, now)).toBe(false);
    });

    it('resumes failed and cancelled runs with their checkpoint and one more attempt', async () => {
      const { id } = await createRun({ max_attempts: 1 });
      await claim('token');
      await db.core.transaction(tx =>
        tx.jobs.saveProgress(
          id,
          'token',
          later(10),
          {
            done: 2,
            changed: 2,
            failed: 0,
            unchanged: 0,
            proposed: 0,
            checkpoint: { row: 3 }
          },
          []
        )
      );
      await db.core.transaction(tx =>
        tx.jobs.settleRun(id, 'token', later(20), {
          status: 'failed',
          error: 'boom'
        })
      );
      expect(await db.jobs.resumeRun(await createRun().then(run => run.id), later(30))).toBe(false);

      expect(await db.jobs.resumeRun(id, later(30))).toBe(true);
      expect(await db.jobs.getRun(id)).toMatchObject({
        status: 'queued',
        error: null,
        completed_at: null,
        planned_at: later(30),
        attempt_count: 1,
        max_attempts: 2,
        progress_done: 2,
        checkpoint: { row: 3 }
      });
    });

    it('lists the runs of a workspace by type prefix', async () => {
      const imported = await createRun({
        job_type: 'import.csv',
        workspace_id: 'ws',
        created_by: 'u'
      });
      await createRun({ job_type: 'import.csv', workspace_id: 'other' });
      await createRun({ job_type: 'imports_x', workspace_id: 'ws' });
      const exported = await createRun({
        job_type: 'export.csv',
        workspace_id: 'ws'
      });

      const { items, total } = await db.jobs.listRuns({
        workspaceId: 'ws',
        jobTypePrefixes: ['import.', 'export.'],
        limit: 10,
        offset: 0
      });
      expect(total).toBe(2);
      expect(items.map(run => run.id).sort()).toEqual([imported.id, exported.id].sort());
      expect(items.find(run => run.id === imported.id)).toMatchObject({
        created_by: 'u'
      });
      expect((await db.jobs.listRuns({ jobTypePrefixes: [], limit: 10, offset: 0 })).total).toBe(0);
    });

    it('lets a new instance take over a job server id', async () => {
      const server = {
        id: 'a',
        name: 'A',
        instance_id: 'first',
        status: 'available' as const,
        last_seen_at: now
      };
      await db.jobs.registerServer(server);
      await db.jobs.registerServer({ ...server, instance_id: 'second' });

      expect(await db.jobs.updateServerStatus('a', 'first', 'unavailable', now)).toBe(false);
      expect(await db.jobs.listServers()).toEqual([{ ...server, instance_id: 'second' }]);
    });
  });
}
