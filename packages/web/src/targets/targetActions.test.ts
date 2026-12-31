import { describe, expect, it } from 'vitest';
import { targetDeliveries } from './targetActions';

const target = { follows: 'live', format: 'json', last_run: null } as const;
const open = { paused: null };

describe('targetDeliveries', () => {
  it('goes by what the target follows', () => {
    const available = (follows: 'live' | 'releases' | null) => {
      const { live, release } = targetDeliveries(open, { ...target, follows });
      return { live: live.available, release: release.available };
    };
    expect(available('live')).toEqual({ live: true, release: false });
    expect(available('releases')).toEqual({ live: false, release: true });
    expect(available(null)).toEqual({ live: true, release: true });
  });

  it('delivers nothing while the channel is paused', () => {
    const paused = { paused: { at: new Date().toISOString(), by: null } };
    const { live, release } = targetDeliveries(paused, target);
    expect([live.ready, release.ready]).toEqual([false, false]);
  });

  it('waits for the delivery that is underway', () => {
    const ready = (status: string) =>
      targetDeliveries(open, { ...target, last_run: { status } as never }).live.ready;
    expect(ready('running')).toBe(false);
    expect(ready('queued')).toBe(false);
    expect(ready('failed')).toBe(true);
  });
});
