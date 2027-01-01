import { describe, expect, it } from 'vitest';
import { targetDeliveries } from './targetActions';

const target = {
  follows: 'live',
  format: 'json',
  method: 'sftp',
  assets: 'none',
  output_template: null,
  last_run: null,
  missing_sources: [] as string[],
  enabled: true,
  live: null
} as const;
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

  it('uploads files again only where they are uploaded, once something was sent', () => {
    const files = (changes: object) => targetDeliveries(open, { ...target, ...changes }).files;
    expect(files({}).available).toBe(false);
    expect(files({ assets: 'files', method: 'http' }).available).toBe(false);
    expect(files({ assets: 'files' })).toEqual({ available: true, ready: false });
    const last_run = { status: 'succeeded' };
    expect(files({ assets: 'files', last_run }).ready).toBe(true);
    expect(files({ assets: 'files', last_run: { status: 'running' } }).ready).toBe(false);
  });

  it('delivers nothing while the channel is paused', () => {
    const paused = { paused: { at: new Date().toISOString(), by: null } };
    const { live, release } = targetDeliveries(paused, target);
    expect([live.ready, release.ready]).toEqual([false, false]);
  });

  it('holds live data, and resuming what sends it, until every required attribute has a source', () => {
    const lacking = { ...target, missing_sources: ['price'] };
    const { live, release, toggle } = targetDeliveries(open, { ...lacking, follows: null });
    expect([live.available, live.ready, release.ready, toggle.ready]).toEqual([
      true,
      false,
      true,
      true
    ]);
    const canToggle = (changes: object) =>
      targetDeliveries(open, { ...lacking, ...changes }).toggle.ready;
    // Pausing is always possible, as is resuming one that is delivered to by hand
    expect(canToggle({ live: { paused: false } })).toBe(true);
    expect(canToggle({ enabled: false })).toBe(true);
    expect(canToggle({ live: { paused: true } })).toBe(false);
    expect(canToggle({ enabled: false, live: { paused: true }, missing_sources: [] })).toBe(true);
  });

  it('waits for the delivery that is underway', () => {
    const ready = (status: string) =>
      targetDeliveries(open, { ...target, last_run: { status } as never }).live.ready;
    expect(ready('running')).toBe(false);
    expect(ready('queued')).toBe(false);
    expect(ready('failed')).toBe(true);
  });
});
