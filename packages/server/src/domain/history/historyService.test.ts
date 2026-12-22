import { describe, expect, it } from 'vitest';
import type { HistoryKind } from './db/historyDatabase';
import { stateAt, summarize } from './historyService';

const change = (
  sequence: number,
  target_key: string,
  old_value: unknown,
  new_value: unknown,
  kind: HistoryKind = 'value'
) => ({ sequence, kind, target_key, old_value, new_value });

const held = (changes: ReturnType<typeof change>[], sequence: number) =>
  stateAt(changes, sequence).map(item => [item.target_key, item.value]);

describe('stateAt', () => {
  it('holds the last value of each target up to the version', () => {
    const changes = [change(1, 'a', null, 'x'), change(2, 'a', 'x', 'y'), change(3, 'a', 'y', 'z')];
    expect(held(changes, 2)).toEqual([['a', 'y']]);
  });

  it('reads a target that first changed later from what that change replaced', () => {
    const changes = [change(3, 'a', 'x', 'y'), change(4, 'a', 'y', 'z'), change(5, 'b', null, 1)];
    expect(held(changes, 2)).toEqual([['a', 'x']]);
  });

  it('leaves out what was removed, and keeps what was changed and changed back', () => {
    const changes = [
      change(1, 'a', null, 'x'),
      change(2, 'a', 'x', null),
      change(3, 'a', null, 'y'),
      change(1, 'b', 'x', 'y'),
      change(2, 'b', 'y', 'x')
    ];
    expect(held(changes, 2)).toEqual([['b', 'x']]);
  });

  it('keeps false, tells kinds apart and leaves out conflicts', () => {
    const changes = [
      change(1, 'web', null, false, 'catalog'),
      change(1, 'web', null, 'x', 'category'),
      change(1, 'web', null, { status: 'open' }, 'conflict')
    ];
    expect(stateAt(changes, 1)).toEqual([
      { kind: 'catalog', target_key: 'web', value: false },
      { kind: 'category', target_key: 'web', value: 'x' }
    ]);
  });
});

describe('summarize', () => {
  const target = (target_key: string, had_old: boolean, has_new: boolean) => ({
    kind: 'value' as const,
    target_key,
    had_old,
    has_new
  });

  it('says what was added, changed and removed, at most three', () => {
    expect(
      summarize([
        target('a', false, true),
        target('b', true, true),
        target('c', true, false),
        target('d', true, true)
      ]).map(item => [item.target_key, item.action])
    ).toEqual([
      ['a', 'added'],
      ['b', 'changed'],
      ['c', 'removed']
    ]);
  });

  it('counts a target once, from its first old to its last new value', () => {
    expect(summarize([target('a', true, false), target('a', false, true)])).toEqual([
      { kind: 'value', target_key: 'a', action: 'changed' }
    ]);
    expect(summarize([target('a', false, true), target('a', true, false)])).toEqual([]);
  });
});
