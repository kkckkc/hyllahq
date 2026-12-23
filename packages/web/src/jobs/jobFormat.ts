import { format, t } from '../i18n/i18n';
import type { JobSchedule } from '@hyllahq/api-types/jobsContract';

/** The name of a weekday, 0 being Sunday, starting a sentence. */
export const weekdayName = (day: number) => {
  // 2023-01-01 was a Sunday
  const name = format().weekday(`2023-01-0${1 + day}`);
  return name.charAt(0).toUpperCase() + name.slice(1);
};

/** Several weekdays in a sentence, in the order of a week that starts on Monday. */
export const weekdayNames = (days: readonly number[]) =>
  days
    .toSorted((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
    .map(weekdayName)
    .join(', ');

/** A short description of how often a schedule fires, e.g. "Every 15 minutes". */
export const describeRecurrence = (recurrence: JobSchedule['recurrence']): string => {
  switch (recurrence.type) {
    case 'interval':
      if (recurrence.minutes % 60 === 0) {
        const hours = recurrence.minutes / 60;
        return t('jobs.everyHours', { count: hours });
      }
      return t('jobs.everyMinutes', { count: recurrence.minutes });
    case 'daily':
      return t('jobs.dailyAt', { time: recurrence.timeUtc });
    case 'weekly':
      return t('jobs.weeklyAt', {
        day: weekdayName(recurrence.weekdayUtc),
        time: recurrence.timeUtc
      });
    case 'weekdays':
      return t('jobs.weeklyAt', {
        day: weekdayNames(recurrence.weekdaysUtc),
        time: recurrence.timeUtc
      });
  }
};

/** How long a run took, or null while it has not both started and finished. */
export const runDuration = (startedAt: string | null, completedAt: string | null) => {
  if (startedAt === null || completedAt === null) return null;
  const ms = new Date(completedAt).getTime() - new Date(startedAt).getTime();
  if (Number.isNaN(ms) || ms < 0) return null;
  if (ms < 1000) return `${format().number(ms)} ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${format().number(seconds)} s`;
  return `${format().number(Math.floor(seconds / 60))} min ${seconds % 60} s`;
};

/**
 * Records processed, e.g. "1,640 / 4,000", with those skipped as unchanged, or null before a run
 * reports any.
 */
export const runProgress = ({
  done,
  total,
  unchanged = 0
}: {
  done: number;
  total: number | null;
  unchanged?: number;
}) => {
  if (total === null && done === 0) return null;
  const written = (n: number) => format().number(n);
  const progress = total === null ? written(done) : `${written(done)} / ${written(total)}`;
  return unchanged > 0
    ? t('jobs.progressUnchanged', { progress, unchanged: written(unchanged) })
    : progress;
};
