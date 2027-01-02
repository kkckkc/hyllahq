import { describe, expect, it } from 'vitest';
import {
  byTurn,
  canCancel,
  canRetry,
  NEW_OPTIONS,
  canRollBack,
  changesIn,
  changeValue,
  releaseDelivery,
  releaseErrors,
  releaseNotes,
  releaseStatus,
  releaseTime,
  releaseTitle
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
    const rolled_back_by = { id: 'undo', number: 2 };
    expect(releaseStatus({ state: 'published', channels, rolled_back_by })).toBe('Rolled back');
    expect(releaseStatus({ state: 'publishing', channels, rolled_back_by })).not.toBe(
      'Rolled back'
    );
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
    expect(canRetry({ state: 'partial', channels })).toBe(true);
    expect(canRetry({ state: 'publishing', channels })).toBe(false);
  });

  it('is not when nothing was frozen, or only products were held back', () => {
    const unfrozen = [part('failed', [['pending', null]], false)];
    expect(canRetry({ state: 'failed', channels: unfrozen })).toBe(false);
    const skipped = [part('partial', [['skipped', null]])];
    expect(canRetry({ state: 'partial', channels: skipped })).toBe(false);
  });
});

describe('canRollBack', () => {
  const sent = {
    state: 'published' as const,
    rollback: false,
    published_at: '2026-01-01T00:00:00.000Z',
    options: { action: 'send' as const }
  };

  it('is offered once products were sent', () => {
    expect(canRollBack(sent)).toBe(true);
    expect(canRollBack({ ...sent, state: 'partial' })).toBe(true);
    // A snapshot that a target was sent by hand
    expect(canRollBack({ ...sent, state: null, options: null })).toBe(true);
  });

  it('is not for one that is underway, took products off or is a rollback', () => {
    expect(canRollBack({ ...sent, state: 'publishing' })).toBe(false);
    expect(canRollBack({ ...sent, published_at: null })).toBe(false);
    expect(canRollBack({ ...sent, options: { action: 'remove' } })).toBe(false);
    expect(canRollBack({ ...sent, rollback: true })).toBe(false);
  });
});

it('names a rollback by the release it undoes', () => {
  const release = { number: 9, name: 'Spring', rollback: false, rollback_of: null };
  expect(releaseTitle(release)).toBe('r9 · Spring');
  const rollback_of = { id: 'source', number: 7, reason: 'Wrong price' };
  expect(releaseTitle({ ...release, rollback: true, rollback_of })).toBe(
    'r9 · Rollback of r7 · Spring'
  );
});

describe('canCancel', () => {
  it('is offered until something was sent', () => {
    const waiting = [part('scheduled', [['pending', null]])];
    expect(canCancel({ state: 'scheduled', channels: waiting })).toBe(true);
    const sending = [part('publishing', [['queued', 'a']])];
    expect(canCancel({ state: 'publishing', channels: sending })).toBe(false);
  });

  it('is offered again while sending it once more waits for sign-off', () => {
    const channels = [
      part('published', [['succeeded', 'a']]),
      part('waiting_approval', [['pending', null]])
    ];
    expect(canCancel({ state: 'waiting_approval', channels })).toBe(true);
    expect(canCancel({ state: 'partial', channels })).toBe(false);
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

describe('releaseDelivery', () => {
  const release = { rolled_back_by: null, blocked_products: 0, channels: [] };

  it('counts the targets of all channels, and tells what went wrong', () => {
    const channels = [part('published', [['succeeded', 'a']]), part('failed', [['failed', 'b']])];
    expect(releaseDelivery({ ...release, channels: channels.slice(0, 1) })).toEqual({
      text: '1 target',
      warn: false
    });
    expect(releaseDelivery({ ...release, blocked_products: 4, channels })).toEqual({
      text: '2 targets · 1 failed · 4 products blocked',
      warn: true
    });
    expect(releaseDelivery({ ...release, rolled_back_by: { id: 'undo', number: 5 } })).toEqual({
      text: 'rolled back by r5',
      warn: true
    });
  });
});

describe('releaseNotes', () => {
  it('tells what holds a release up, else what it changes', () => {
    const release = {
      state: 'waiting_approval' as const,
      blocked_products: 1,
      changed_products: 3,
      approval_role: 'role',
      approval_label: 'Publisher'
    };
    expect(releaseNotes(release)).toEqual({
      text: '1 product blocked · waits for Publisher to sign off',
      warn: true
    });
    expect(releaseNotes({ ...release, state: 'published', blocked_products: 0 })).toEqual({
      text: '3 products change',
      warn: false
    });
  });
});

describe('byTurn', () => {
  it('has the soonest first, then the newest without a time', () => {
    const at = (number: number, time?: string) => ({
      number,
      options: {
        ...NEW_OPTIONS,
        timing: time ? { mode: 'scheduled' as const, at: time } : { mode: 'now' as const }
      }
    });
    const releases = [at(4), at(1, '2026-03-01T00:00:00Z'), at(5), at(2, '2026-02-01T00:00:00Z')];
    expect(releases.toSorted(byTurn).map(({ number }) => number)).toEqual([2, 1, 5, 4]);
  });
});

describe('changesIn', () => {
  it('counts a field that several targets get once', () => {
    const change = (...fields: string[]) => ({
      entity_id: 'a',
      kind: 'changed' as const,
      fields: fields.map(field => ({ field, before: 1, after: 2 }))
    });
    expect(changesIn([change('name', 'size'), change('name'), change()])).toBe(3);
  });
});
