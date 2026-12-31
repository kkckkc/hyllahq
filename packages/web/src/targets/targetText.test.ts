import type { LiveState } from '@hyllahq/api-types/liveDelivery';
import { describe, expect, it } from 'vitest';
import {
  isPaused,
  lastResult,
  nextRunOf,
  targetState,
  updatesOf,
  withoutPlace
} from './targetText';

const live: LiveState = {
  recurrence: { type: 'interval', minutes: 60 },
  paused: false,
  pause_reason: null,
  next_run_at: '2026-01-01T10:00:00.000Z',
  full_recurrence: null,
  next_full_run_at: null,
  settings: null
};

describe('updatesOf', () => {
  it('tells what decides when a target is sent something', () => {
    expect(updatesOf({ follows: 'live', live })).toBe('automatic');
    expect(updatesOf({ follows: 'live', live: null })).toBe('manual');
    expect(updatesOf({ follows: 'releases', live: null })).toBe('releases');
    expect(updatesOf({ follows: null, live: null })).toBeNull();
  });
});

describe('targetState', () => {
  it('is paused with the target or with its schedule alone', () => {
    const stopped = { ...live, paused: true, next_run_at: null };
    expect(targetState({ enabled: false, live: null })).toBe('Paused');
    expect(targetState({ enabled: true, live: stopped })).toBe('Paused');
    expect(isPaused({ enabled: true, live: null })).toBe(false);
  });

  it('tells when it is next sent something, if that is known', () => {
    expect(targetState({ enabled: true, live })).toMatch(/^Next run: /);
    expect(targetState({ enabled: true, live: null })).toBe('');
  });
});

it('is next sent something at the earlier of its two times', () => {
  const [before, after] = ['2026-01-01T09:00:00.000Z', '2026-01-04T03:00:00.000Z'];
  expect(nextRunOf({ live: { ...live, next_full_run_at: before } })).toBe(before);
  expect(nextRunOf({ live: { ...live, next_full_run_at: after } })).toBe(live.next_run_at);
  expect(nextRunOf({ live: null })).toBeNull();
});

it('tells that nothing was delivered yet', () => {
  expect(lastResult({ last_run: null })).toBe('Never delivered');
});

describe('withoutPlace', () => {
  it('leaves out only where records are scored', () => {
    const status = { field: 'status' as const, op: 'any_of' as const, values: ['active' as const] };
    const ready = {
      field: 'readiness' as const,
      channel: 'web',
      locale: 'en',
      value: 'ready' as const
    };
    expect(withoutPlace({ match: 'all', conditions: [status, ready] }).conditions).toEqual([
      status,
      { ...ready, channel: '', locale: '' }
    ]);
  });
});
