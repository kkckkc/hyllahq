import type { JobSchedule } from '@hyllahq/api-types/jobsContract';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** A short description of how often a schedule fires, e.g. "Every 15 minutes". */
export const describeRecurrence = (recurrence: JobSchedule['recurrence']): string => {
  switch (recurrence.type) {
    case 'interval':
      if (recurrence.minutes % 60 === 0) {
        const hours = recurrence.minutes / 60;
        return hours === 1 ? 'Every hour' : `Every ${hours} hours`;
      }
      return recurrence.minutes === 1 ? 'Every minute' : `Every ${recurrence.minutes} minutes`;
    case 'daily':
      return `Daily at ${recurrence.timeUtc} UTC`;
    case 'weekly':
      return `${WEEKDAYS[recurrence.weekdayUtc] ?? `Day ${recurrence.weekdayUtc}`} at ${recurrence.timeUtc} UTC`;
  }
};

/** How long a run took, or null while it has not both started and finished. */
export const runDuration = (startedAt: string | null, completedAt: string | null) => {
  if (startedAt === null || completedAt === null) return null;
  const ms = new Date(completedAt).getTime() - new Date(startedAt).getTime();
  if (Number.isNaN(ms) || ms < 0) return null;
  if (ms < 1000) return `${ms} ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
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
  const format = (n: number) => n.toLocaleString('en');
  const progress = total === null ? format(done) : `${format(done)} / ${format(total)}`;
  return unchanged > 0 ? `${progress} (${format(unchanged)} unchanged)` : progress;
};
