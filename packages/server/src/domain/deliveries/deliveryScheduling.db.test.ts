import { FAST_PATH_JOB_TYPE } from '@hyllahq/api-types/deliveriesContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { syncFastPathSchedule } from './deliveryScheduling';

let db: DatabaseAdapter;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.core.close();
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
