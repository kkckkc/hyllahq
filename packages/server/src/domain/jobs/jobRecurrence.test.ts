import { describe, expect, it } from 'vitest';
import { type JobRecurrence, nextOccurrence } from './jobRecurrence';

const next = (recurrence: JobRecurrence, after: string) =>
  nextOccurrence(recurrence, new Date(after)).toISOString();

// 2026-01-01 is a Thursday
describe('nextOccurrence', () => {
  it.each<[JobRecurrence, string, string]>([
    [{ type: 'interval', minutes: 60 }, '2026-01-01T12:30:00Z', '2026-01-01T13:00:00.000Z'],
    [{ type: 'interval', minutes: 60 }, '2026-01-01T13:00:00Z', '2026-01-01T14:00:00.000Z'],
    [{ type: 'daily', timeUtc: '02:00' }, '2026-01-01T01:00:00Z', '2026-01-01T02:00:00.000Z'],
    [{ type: 'daily', timeUtc: '02:00' }, '2026-01-01T02:00:00Z', '2026-01-02T02:00:00.000Z'],
    [
      { type: 'weekly', weekdayUtc: 1, timeUtc: '08:15' },
      '2026-01-01T12:00:00Z',
      '2026-01-05T08:15:00.000Z'
    ],
    [
      { type: 'weekly', weekdayUtc: 4, timeUtc: '08:00' },
      '2026-01-01T08:00:00Z',
      '2026-01-08T08:00:00.000Z'
    ],
    [
      { type: 'weekdays', weekdaysUtc: [1, 4, 5], timeUtc: '08:00' },
      '2026-01-01T08:00:00Z',
      '2026-01-02T08:00:00.000Z'
    ],
    [
      { type: 'weekdays', weekdaysUtc: [3, 1], timeUtc: '08:00' },
      '2026-01-01T08:00:00Z',
      '2026-01-05T08:00:00.000Z'
    ]
  ])('finds the occurrence of %o after %s', (recurrence, after, expected) => {
    expect(next(recurrence, after)).toBe(expected);
  });

  it.each<JobRecurrence>([
    { type: 'interval', minutes: 0 },
    { type: 'daily', timeUtc: '24:00' },
    { type: 'weekly', weekdayUtc: 7, timeUtc: '00:00' },
    { type: 'weekdays', weekdaysUtc: [], timeUtc: '00:00' }
  ])('rejects %o', recurrence => {
    expect(() => nextOccurrence(recurrence, new Date())).toThrow();
  });
});
