import type { ThrottleDb } from './db/authDatabase';

const MINUTE = 60_000;

/** A counter that has seen no attempts for this long starts over, including its lock level. */
export const THROTTLE_RESET_MS = 24 * 60 * MINUTE;

export type ThrottleRule = {
  /** Attempts that trigger a lock. */
  limit: number;
  /** Attempts are counted within this period, or until reset if null. */
  windowMs: number | null;
  /** Lock length, given the number of earlier locks. */
  lockMs: (lockouts: number) => number;
};

export const throttleRules = {
  accountAndIp: {
    limit: 5,
    windowMs: null,
    lockMs: (lockouts: number) => Math.min(MINUTE * 2 ** lockouts, 60 * MINUTE)
  },
  ip: { limit: 20, windowMs: 15 * MINUTE, lockMs: () => 15 * MINUTE },
  // Loose and short, as anyone who knows a username can trigger it
  account: { limit: 50, windowMs: 15 * MINUTE, lockMs: () => MINUTE },
  // Password reset requests, which send email
  resetIp: { limit: 10, windowMs: 15 * MINUTE, lockMs: () => 15 * MINUTE },
  resetEmail: { limit: 3, windowMs: 15 * MINUTE, lockMs: () => 15 * MINUTE }
} satisfies Record<string, ThrottleRule>;

export const lockRemainingMs = (throttle: ThrottleDb, now: Date) =>
  Math.max(0, (throttle.locked_until?.getTime() ?? 0) - now.getTime());

const olderThan = (date: Date | null, ms: number, now: Date) =>
  date !== null && now.getTime() - date.getTime() >= ms;

/** Counts an attempt on a counter that is not locked, locking it if this reaches the limit. */
export const countAttempt = (throttle: ThrottleDb, rule: ThrottleRule, now: Date) => {
  const idle = olderThan(throttle.last_attempt_at, THROTTLE_RESET_MS, now);
  const expired =
    rule.windowMs !== null && olderThan(throttle.window_started_at, rule.windowMs, now);
  const previous = idle || expired ? 0 : throttle.failures;
  const lockouts = idle ? 0 : throttle.lockouts;
  const locks = previous + 1 >= rule.limit;

  const next: ThrottleDb = {
    key: throttle.key,
    failures: locks ? 0 : previous + 1,
    lockouts: locks ? lockouts + 1 : lockouts,
    window_started_at: previous === 0 ? now : throttle.window_started_at,
    last_attempt_at: now,
    locked_until: locks ? new Date(now.getTime() + rule.lockMs(lockouts)) : null
  };
  return { next, locks };
};

/** Takes back an attempt that turned out to have the right password. */
export const refundAttempt = (
  throttle: ThrottleDb,
  rule: ThrottleRule,
  locked: boolean
): ThrottleDb =>
  locked
    ? {
        ...throttle,
        failures: rule.limit - 1,
        lockouts: Math.max(0, throttle.lockouts - 1),
        locked_until: null
      }
    : { ...throttle, failures: Math.max(0, throttle.failures - 1) };
