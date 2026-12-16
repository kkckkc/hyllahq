import { describe, expect, it } from 'vitest';
import { byDay, filterOf } from './notificationGroups';

describe('inbox', () => {
  it('sorts kinds into filters', () => {
    expect(filterOf('comment.reply')).toBe('comments');
    expect(filterOf('change.submitted')).toBe('changes');
    expect(filterOf('bulk.finished')).toBe('system');
  });

  it('groups what is next to each other by day', () => {
    const items = ['2026-12-16T09:00', '2026-12-16T08:00', '2026-12-15T23:00'].map(created_at => ({
      created_at
    }));
    expect(byDay(items, at => at.slice(0, 10)).map(group => group.items.length)).toEqual([2, 1]);
  });
});
