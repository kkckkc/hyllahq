export type JobRecurrence =
  | { type: 'interval'; minutes: number }
  | { type: 'daily'; timeUtc: string }
  | { type: 'weekly'; weekdayUtc: number; timeUtc: string }
  | { type: 'weekdays'; weekdaysUtc: number[]; timeUtc: string };

const DAY_MS = 86_400_000;

const timeOfDayMs = (value: string) => {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) throw new Error(`Invalid UTC time '${value}', expected HH:mm`);
  return (Number(match[1]) * 60 + Number(match[2])) * 60_000;
};

// The first time after `after` that is a whole number of periods from `anchor`
const nextAligned = (after: number, anchor: number, period: number) =>
  anchor + (Math.floor((after - anchor) / period) + 1) * period;

/** The first occurrence strictly after the given time. Intervals count from the Unix epoch. */
export const nextOccurrence = (recurrence: JobRecurrence, after: Date): Date => {
  const time = after.getTime();
  switch (recurrence.type) {
    case 'interval': {
      if (!Number.isInteger(recurrence.minutes) || recurrence.minutes < 1) {
        throw new Error('Interval minutes must be a positive integer');
      }
      return new Date(nextAligned(time, 0, recurrence.minutes * 60_000));
    }
    case 'daily':
      return new Date(nextAligned(time, timeOfDayMs(recurrence.timeUtc), DAY_MS));
    case 'weekly': {
      const { weekdayUtc } = recurrence;
      if (!Number.isInteger(weekdayUtc) || weekdayUtc < 0 || weekdayUtc > 6) {
        throw new Error('Weekday must be between 0 (Sunday) and 6');
      }
      // The epoch was a Thursday
      const anchor = ((weekdayUtc + 3) % 7) * DAY_MS + timeOfDayMs(recurrence.timeUtc);
      return new Date(nextAligned(time, anchor, 7 * DAY_MS));
    }
    case 'weekdays': {
      const { weekdaysUtc, timeUtc } = recurrence;
      if (weekdaysUtc.length === 0) throw new Error('Choose at least one weekday');
      return new Date(
        Math.min(
          ...weekdaysUtc.map(weekdayUtc =>
            nextOccurrence({ type: 'weekly', weekdayUtc, timeUtc }, after).getTime()
          )
        )
      );
    }
  }
};
