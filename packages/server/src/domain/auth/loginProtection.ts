import type { DatabaseAdapter } from '../../db/database';
import {
  countAttempt,
  lockRemainingMs,
  refundAttempt,
  THROTTLE_RESET_MS,
  type ThrottleRule,
  throttleRules
} from './throttlePolicy';

type Counter = { key: string; rule: ThrottleRule; clearOnSuccess: boolean };

export type Reservation = (Counter & { locked: boolean })[];

export type ReservationResult =
  | { status: 'blocked'; retryAfterSeconds: number }
  | { status: 'reserved'; reservation: Reservation };

// Always in this order, so concurrent transactions cannot deadlock
const countersFor = (accountKey: string, ipKey: string): Counter[] => [
  {
    key: `account:${accountKey}`,
    rule: throttleRules.account,
    clearOnSuccess: false
  },
  { key: `ip:${ipKey}`, rule: throttleRules.ip, clearOnSuccess: false },
  {
    key: `pair:${accountKey}|${ipKey}`,
    rule: throttleRules.accountAndIp,
    clearOnSuccess: true
  }
];

/**
 * Counts a login attempt before the password is checked, so that parallel requests cannot get
 * past a limit. Nothing is counted if any counter is locked.
 */
export const reserveAttempt = (
  db: DatabaseAdapter,
  accountKey: string,
  ipKey: string,
  now = new Date()
): Promise<ReservationResult> =>
  db.core.transaction<ReservationResult>(async tx => {
    const rows = [];
    for (const counter of countersFor(accountKey, ipKey)) {
      rows.push({ counter, row: await tx.auth.lockThrottle(counter.key, now) });
    }

    const remaining = Math.max(...rows.map(({ row }) => lockRemainingMs(row, now)));
    if (remaining > 0) {
      return {
        status: 'blocked',
        retryAfterSeconds: Math.ceil(remaining / 1000)
      };
    }

    const reservation: Reservation = [];
    for (const { counter, row } of rows) {
      const { next, locks } = countAttempt(row, counter.rule, now);
      await tx.auth.saveThrottle(next);
      reservation.push({ ...counter, locked: locks });
    }
    return { status: 'reserved', reservation };
  });

/** For an attempt with the right password. A failed one needs nothing, as it is already counted. */
export const releaseAttempt = (db: DatabaseAdapter, reservation: Reservation, now = new Date()) =>
  db.core.transaction(async tx => {
    for (const { key, rule, clearOnSuccess, locked } of reservation) {
      if (clearOnSuccess) {
        await tx.auth.deleteThrottle(key);
      } else {
        const row = await tx.auth.lockThrottle(key, now);
        await tx.auth.saveThrottle(refundAttempt(row, rule, locked));
      }
    }
  });

export const purgeExpiredLoginData = async (
  db: DatabaseAdapter,
  retentionDays: number,
  now = new Date()
) => {
  await db.auth.deleteSecurityEventsBefore(new Date(now.getTime() - retentionDays * 86_400_000));
  await db.auth.deleteStaleThrottles(new Date(now.getTime() - THROTTLE_RESET_MS));
};
