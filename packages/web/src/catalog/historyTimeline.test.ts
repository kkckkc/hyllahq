import type { HistoryLiveChannel, HistoryRelease } from '@hyllahq/api-types/historyContract';
import { describe, expect, it } from 'vitest';
import { groupLive, liveVersions, timelineOf } from './historyTimeline';

const at = (hour: number) => `2026-01-01T${String(hour).padStart(2, '0')}:00:00.000Z`;
const version = (sequence: number, hour: number) => ({ sequence, created_at: at(hour) });
const release = (id: string, hour: number): HistoryRelease => ({
  id,
  name: id,
  channel: 'web',
  locale: '',
  published_at: at(hour),
  version: 1,
  rollback: false
});
const channel = (label: string, rest: Partial<HistoryLiveChannel> = {}): HistoryLiveChannel => ({
  channel: label.toLowerCase(),
  label,
  state: 'none',
  release: null,
  version: null,
  ...rest
});

describe('timelineOf', () => {
  const order = (...args: Parameters<typeof timelineOf<ReturnType<typeof version>>>) =>
    timelineOf(...args).map(entry =>
      entry.kind === 'version' ? entry.version.sequence : entry.release.id
    );

  it('puts releases between the versions they were published between', () => {
    expect(
      order(
        [version(3, 12), version(2, 8)],
        [release('new', 14), release('mid', 10), release('old', 6)]
      )
    ).toEqual(['new', 3, 'mid', 2, 'old']);
  });

  it('puts a release above a version of the same time', () => {
    expect(order([version(1, 8)], [release('same', 8)])).toEqual(['same', 1]);
  });

  it('shows releases without versions', () => {
    expect(order([], [release('only', 8)])).toEqual(['only']);
  });
});

describe('live channels', () => {
  const spring = { state: 'release' as const, release: { id: 'r1', name: 'Spring' }, version: 8 };
  const channels = [
    channel('Amazon'),
    channel('Google', { ...spring, release: { id: 'r2', name: 'Spring' } }),
    channel('Marketplace', { state: 'delivery' }),
    channel('Kiosk', { state: 'delivery', version: 8 }),
    channel('App', { state: 'delivery', version: 8 }),
    channel('Outlet', { state: 'removed' }),
    channel('Web shop', spring),
    channel('Web shop', { ...spring, release: { id: 'r0', name: 'Winter' }, version: 5 })
  ];

  it('groups channels by what they hold', () => {
    expect(groupLive(channels)).toEqual({
      releases: [
        { id: 'r2', name: 'Spring', version: 8, channels: ['Google', 'Web shop'] },
        { id: 'r0', name: 'Winter', version: 5, channels: ['Web shop'] }
      ],
      deliveries: [
        { version: null, channels: ['Marketplace'] },
        { version: 8, channels: ['Kiosk', 'App'] }
      ],
      removed: ['Outlet'],
      none: ['Amazon']
    });
  });

  it('knows where each version is live', () => {
    expect([...liveVersions(channels)]).toEqual([
      [8, ['Google', 'Kiosk', 'App', 'Web shop']],
      [5, ['Web shop']]
    ]);
  });
});
