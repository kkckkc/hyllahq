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
        error: null
      });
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
          tx.jobs.settleRun(id, token, at, { status: 'succeeded', result: { ok: true } })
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
      const { items } = await db.jobs.listRuns({ status: 'queued', limit: 10, offset: 0 });
      expect(items.map(run => run.id)).toEqual([queued.id]);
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
