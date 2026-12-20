import { DELIVERY_JOB_TYPE, FAST_PATH_JOB_TYPE } from '@hyllahq/api-types/deliveriesContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { syncDeliverySchedule, syncFastPathSchedule } from './deliveryScheduling';

let db: DatabaseAdapter;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.core.close();
});

const target = { id: 't1', recurrence: { type: 'interval', minutes: 60 } as const, enabled: true };

describe('syncDeliverySchedule', () => {
  it('creates a schedule for a target with a recurrence', async () => {
    const id = await syncDeliverySchedule(db, target);
    const schedule = await db.jobs.getScheduleByName('delivery:t1');
    expect(schedule?.id).toBe(id);
    expect(schedule?.job_type).toBe(DELIVERY_JOB_TYPE);
    expect(schedule?.payload).toEqual({ target_id: 't1' });
    expect(schedule?.enabled).toBe(true);
  });

  it('disables the schedule with the target', async () => {
    await syncDeliverySchedule(db, target);
    await syncDeliverySchedule(db, { ...target, enabled: false });
    expect((await db.jobs.getScheduleByName('delivery:t1'))?.enabled).toBe(false);
  });

  it('removes the schedule when the recurrence goes', async () => {
    await syncDeliverySchedule(db, target);
    expect(await syncDeliverySchedule(db, { ...target, recurrence: null })).toBeNull();
    expect(await db.jobs.getScheduleByName('delivery:t1')).toBeNull();
  });
});

describe('syncFastPathSchedule', () => {
  const fast = { id: 't1', enabled: true, fast_path: { fields: ['price'], key_fields: [] } };
  const schedule = () => db.jobs.getScheduleByName('delivery-fast:t1');

  it('looks for changes every five minutes while the target is enabled', async () => {
    await syncFastPathSchedule(db, fast);
    expect(await schedule()).toMatchObject({
      job_type: FAST_PATH_JOB_TYPE,
      recurrence: { type: 'interval', minutes: 5 },
      payload: { target_id: 't1' },
      enabled: true
    });
    await syncFastPathSchedule(db, { ...fast, enabled: false });
    expect((await schedule())?.enabled).toBe(false);
  });

  it('is removed with the fast path', async () => {
    await syncFastPathSchedule(db, fast);
    await syncFastPathSchedule(db, { ...fast, fast_path: null });
    expect(await schedule()).toBeNull();
  });
});
