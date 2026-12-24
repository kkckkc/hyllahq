import type { RecurringRecurrence } from '@hyllahq/api-types/recurringContract';
import { createFormatter } from '@hyllahq/api-types/formatting';
import { detectPreferences } from '@hyllahq/api-types/preferences';
import { describe, expect, it } from 'vitest';
import { draftOf, newRecurrence, recurrenceOf } from './recurrenceTime';

const offsetIn = (zone: string, at: string) =>
  createFormatter(detectPreferences(['en-GB'], zone)).utcOffset(at);
const weekdays = (time: string, days: number[]) => ({
  ...newRecurrence(),
  type: 'weekdays' as const,
  time,
  days
});

describe('recurrences in the time zone of the user', () => {
  it.each<[string, string, number[], RecurringRecurrence]>([
    [
      'Europe/Stockholm',
      '06:00',
      [1, 5],
      { type: 'weekdays', weekdaysUtc: [1, 5], timeUtc: '05:00' }
    ],
    // Just after midnight it is still the day before in UTC
    [
      'Europe/Stockholm',
      '00:30',
      [0, 1],
      { type: 'weekdays', weekdaysUtc: [0, 6], timeUtc: '23:30' }
    ],
    // Late in the evening it is the next day already
    [
      'America/New_York',
      '21:00',
      [5, 6],
      { type: 'weekdays', weekdaysUtc: [0, 6], timeUtc: '02:00' }
    ],
    ['Asia/Kolkata', '05:00', [3], { type: 'weekdays', weekdaysUtc: [2], timeUtc: '23:30' }]
  ])('keeps %s %s on %o in UTC, and shows it as entered', (zone, time, days, saved) => {
    const offset = offsetIn(zone, '2026-01-15T12:00:00Z');
    const draft = weekdays(time, days);
    expect(recurrenceOf(draft, offset)).toEqual(saved);
    expect(draftOf(saved, offset)).toMatchObject({ type: 'weekdays', time, days });
  });

  it('follows daylight saving time', () => {
    const offset = offsetIn('Europe/Stockholm', '2026-07-15T12:00:00Z');
    expect(recurrenceOf({ ...newRecurrence(), time: '06:00' }, offset)).toEqual({
      type: 'daily',
      timeUtc: '04:00'
    });
  });

  it('leaves intervals alone', () => {
    const draft = { ...newRecurrence(), type: 'interval' as const, minutes: '90' };
    expect(recurrenceOf(draft, 60)).toEqual({ type: 'interval', minutes: 90 });
    expect(draftOf({ type: 'interval', minutes: 90 }, 60)).toMatchObject({ minutes: '90' });
  });
});
