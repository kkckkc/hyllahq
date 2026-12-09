import { describe, expect, it } from 'vitest';
import { relativeTime } from './relativeTime';

const now = new Date('2026-12-09T12:00:00Z');

describe('relativeTime', () => {
  it('describes recent changes briefly', () => {
    expect(relativeTime('2026-12-09T11:59:40Z', now)).toBe('Just now');
    expect(relativeTime('2026-12-09T11:56:00Z', now)).toBe('4 min ago');
    expect(relativeTime('2026-12-09T09:00:00Z', now)).toBe('3 h ago');
    expect(relativeTime('2026-12-08T09:00:00Z', now)).toBe('Yesterday');
    expect(relativeTime('2026-12-05T12:00:00Z', now)).toBe('4 days ago');
  });

  it('shows the date for older changes and nothing for bad input', () => {
    expect(relativeTime('2026-11-01T08:00:00Z', now)).toBe('2026-11-01');
    expect(relativeTime('nope', now)).toBe('');
  });
});
