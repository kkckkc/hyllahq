import { describe, expect, it } from 'vitest';
import type { ThrottleDb } from './db/authDatabase';
import {
  countAttempt,
  refundAttempt,
  THROTTLE_RESET_MS,
  type ThrottleRule,
  throttleRules
} from './throttlePolicy';

const start = new Date('2026-01-01T12:00:00.000Z');
const later = (ms: number) => new Date(start.getTime() + ms);

const empty: ThrottleDb = {
  key: 'key',
  failures: 0,
  lockouts: 0,
  window_started_at: start,
  last_attempt_at: null,
  locked_until: null
};

const attempts = (count: number, rule: ThrottleRule, from = empty, now = start) => {
  let result = { next: from, locks: false };
  for (let i = 0; i < count; i++) result = countAttempt(result.next, rule, now);
  return result;
};

const lockLength = (throttle: ThrottleDb, now: Date) =>
  throttle.locked_until!.getTime() - now.getTime();

describe('throttle policy', () => {
  const rule = throttleRules.accountAndIp;

  it('locks when the limit is reached', () => {
    expect(attempts(4, rule).locks).toBe(false);

    const { next, locks } = attempts(5, rule);
    expect(locks).toBe(true);
    expect(lockLength(next, start)).toBe(60_000);
  });

  it('doubles the lock each time, up to an hour', () => {
    let throttle = empty;
    const minutes = Array.from({ length: 8 }, () => {
      throttle = attempts(5, rule, throttle).next;
      return lockLength(throttle, start) / 60_000;
    });

    expect(minutes).toEqual([1, 2, 4, 8, 16, 32, 60, 60]);
  });

  it('starts over after a day without attempts', () => {
    const locked = attempts(5, rule).next;
    const now = later(THROTTLE_RESET_MS);

    expect(lockLength(attempts(5, rule, locked, now).next, now)).toBe(60_000);
  });

  it('forgets attempts outside the window', () => {
    const { next } = attempts(19, throttleRules.ip);

    expect(countAttempt(next, throttleRules.ip, later(14 * 60_000)).locks).toBe(true);
    expect(countAttempt(next, throttleRules.ip, later(15 * 60_000)).next.failures).toBe(1);
  });

  it('takes back an attempt, including the lock it caused', () => {
    const { next, locks } = attempts(5, rule);

    expect(refundAttempt(next, rule, locks)).toMatchObject({
      failures: 4,
      lockouts: 0,
      locked_until: null
    });
  });
});
