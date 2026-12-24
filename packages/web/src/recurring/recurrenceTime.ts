import type { RecurringRecurrence } from '@hyllahq/api-types/recurringContract';

/** When to repeat, as it is entered: the time and days are those of the user. */
export type RecurrenceDraft = {
  type: RecurringRecurrence['type'];
  minutes: string;
  /** HH:mm */
  time: string;
  /** 0 is Sunday */
  days: number[];
};

export const newRecurrence = (): RecurrenceDraft => ({
  type: 'daily',
  minutes: '60',
  time: '06:00',
  days: [1, 2, 3, 4, 5]
});

const DAY = 1440;

/** The time a number of minutes later, and by how many days that moves it. */
const moved = (time: string, minutes: number) => {
  const [hour, minute] = time.split(':').map(Number);
  const total = hour! * 60 + minute! + minutes;
  const at = ((total % DAY) + DAY) % DAY;
  const two = (value: number) => String(value).padStart(2, '0');
  return { time: `${two(Math.floor(at / 60))}:${two(at % 60)}`, days: Math.floor(total / DAY) };
};

const movedDays = (days: readonly number[], by: number) =>
  days.map(day => (day + by + 7) % 7).toSorted((a, b) => a - b);

/** What to save for what was entered by someone whose clock is `offset` minutes ahead of UTC. */
export const recurrenceOf = (draft: RecurrenceDraft, offset: number): RecurringRecurrence => {
  if (draft.type === 'interval') return { type: 'interval', minutes: Number(draft.minutes) };
  const { time, days } = moved(draft.time, -offset);
  return draft.type === 'daily'
    ? { type: 'daily', timeUtc: time }
    : { type: 'weekdays', weekdaysUtc: movedDays(draft.days, days), timeUtc: time };
};

export const draftOf = (recurrence: RecurringRecurrence, offset: number): RecurrenceDraft => {
  const draft = { ...newRecurrence(), type: recurrence.type };
  if (recurrence.type === 'interval') return { ...draft, minutes: String(recurrence.minutes) };
  const { time, days } = moved(recurrence.timeUtc, offset);
  return recurrence.type === 'daily'
    ? { ...draft, time }
    : { ...draft, time, days: movedDays(recurrence.weekdaysUtc, days) };
};
