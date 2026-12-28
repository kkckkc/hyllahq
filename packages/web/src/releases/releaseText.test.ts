import { describe, expect, it } from 'vitest';
import {
  canCancel,
  canRetry,
  changeValue,
  releaseErrors,
  releaseStatus,
  releaseTime
} from './releaseText';

const part = (state: string, targets: [string, string | null][], captured = true) => ({
  captured_at: captured ? '2026-01-01T00:00:00.000Z' : null,
  publication: { state, targets: targets.map(([status, run_id]) => ({ status, run_id })) }
});

describe('releaseStatus', () => {
  it('is that of the plan, or of the snapshot when nothing was planned', () => {
    const channels = [{ status: 'ready' as const }];
    expect(releaseStatus({ state: 'published', channels })).toBe('Published');
    expect(releaseStatus({ state: null, channels })).toBe('Ready');
  });
});

describe('releaseTime', () => {
  const at = '2026-03-04T10:00:00.000Z';
  const made = { created_at: '2026-01-01T10:00:00.000Z', published_at: null };
  const options = { timing: { mode: 'scheduled' as const, at } };

  it('is when it was sent, else when it is planned for, else when it was made', () => {
    expect(releaseTime({ ...made, state: 'published', published_at: at, options })).toMatch(
      /^First sent/
    );
    expect(releaseTime({ ...made, state: 'scheduled', options })).toContain('2026');
    expect(releaseTime({ ...made, state: 'scheduled', options })).not.toMatch(/^(Sent|Made)/);
    expect(releaseTime({ ...made, state: 'cancelled', options })).toMatch(/^Made/);
  });
});

describe('changeValue', () => {
  it('shows nothing as a dash and keeps zero and false', () => {
    expect([null, '', 0, false, 'Red', ['a']].map(changeValue)).toEqual([
      '–',
      '–',
      '0',
      'false',
      'Red',
      '["a"]'
    ]);
  });
});

describe('canRetry', () => {
  it('is offered where a target failed after the release was frozen', () => {
    const channels = [part('published', [['succeeded', 'a']]), part('failed', [['failed', 'b']])];
    expect(canRetry({ state: 'partial', rollback: false, channels })).toBe(true);
    expect(canRetry({ state: 'partial', rollback: true, channels })).toBe(false);
    expect(canRetry({ state: 'publishing', rollback: false, channels })).toBe(false);
  });

  it('is not when nothing was frozen, or only products were held back', () => {
    const unfrozen = [part('failed', [['pending', null]], false)];
    expect(canRetry({ state: 'failed', rollback: false, channels: unfrozen })).toBe(false);
    const skipped = [part('partial', [['skipped', null]])];
    expect(canRetry({ state: 'partial', rollback: false, channels: skipped })).toBe(false);
  });
});

describe('canCancel', () => {
  it('is offered until something was sent', () => {
    const waiting = [part('scheduled', [['pending', null]])];
    expect(canCancel({ state: 'scheduled', rollback: false, channels: waiting })).toBe(true);
    const sending = [part('publishing', [['queued', 'a']])];
    expect(canCancel({ state: 'publishing', rollback: false, channels: sending })).toBe(false);
  });

  it('is offered again while sending it once more waits for sign-off', () => {
    const channels = [
      part('published', [['succeeded', 'a']]),
      part('waiting_approval', [['pending', null]])
    ];
    expect(canCancel({ state: 'waiting_approval', rollback: false, channels })).toBe(true);
    expect(canCancel({ state: 'partial', rollback: false, channels })).toBe(false);
  });
});

it('tells an error once when all channels have it', () => {
  const channels = (...errors: (string | null)[]) =>
    errors.map(error => ({ publication: { error } })) as Parameters<typeof releaseErrors>[0];
  expect(releaseErrors(channels('target_changed', 'target_changed'))).toEqual({
    shared: 'target_changed',
    own: [null, null]
  });
  expect(releaseErrors(channels(null, 'no_matches'))).toEqual({
    shared: null,
    own: [null, 'no_matches']
  });
});
