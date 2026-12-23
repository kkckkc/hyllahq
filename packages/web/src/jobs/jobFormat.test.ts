import { describe, expect, it } from 'vitest';
import { describeRecurrence, runDuration, runProgress } from './jobFormat';

describe('describeRecurrence', () => {
  it('describes intervals in minutes and hours', () => {
    expect(describeRecurrence({ type: 'interval', minutes: 1 })).toBe('Every minute');
    expect(describeRecurrence({ type: 'interval', minutes: 15 })).toBe('Every 15 minutes');
    expect(describeRecurrence({ type: 'interval', minutes: 60 })).toBe('Every hour');
    expect(describeRecurrence({ type: 'interval', minutes: 360 })).toBe('Every 6 hours');
  });

  it('describes daily and weekly schedules', () => {
    expect(describeRecurrence({ type: 'daily', timeUtc: '03:30' })).toBe('Daily at 03:30 UTC');
    expect(describeRecurrence({ type: 'weekly', weekdayUtc: 1, timeUtc: '06:00' })).toBe(
      'Monday at 06:00 UTC'
    );
    expect(describeRecurrence({ type: 'weekdays', weekdaysUtc: [0, 1, 5], timeUtc: '06:00' })).toBe(
      'Monday, Friday, Sunday at 06:00 UTC'
    );
  });
});

describe('runDuration', () => {
  it('is null until the run has finished', () => {
    expect(runDuration(null, null)).toBeNull();
    expect(runDuration('2026-01-01T00:00:00Z', null)).toBeNull();
  });

  it('formats milliseconds, seconds and minutes', () => {
    expect(runDuration('2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.250Z')).toBe('250 ms');
    expect(runDuration('2026-01-01T00:00:00Z', '2026-01-01T00:00:05Z')).toBe('5 s');
    expect(runDuration('2026-01-01T00:00:00Z', '2026-01-01T00:02:05Z')).toBe('2 min 5 s');
  });
});

describe('runProgress', () => {
  it('shows records done, of the total when it is known', () => {
    expect(runProgress({ done: 0, total: null })).toBeNull();
    expect(runProgress({ done: 12, total: null })).toBe('12');
    expect(runProgress({ done: 1640, total: 4000 })).toBe('1,640 / 4,000');
    expect(runProgress({ done: 1640, total: 4000, unchanged: 1200 })).toBe(
      '1,640 / 4,000 (1,200 unchanged)'
    );
  });
});
