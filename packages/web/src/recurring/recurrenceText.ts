import type { RecurringRecurrence } from '@hyllahq/api-types/recurringContract';
import { format, t } from '../i18n/i18n';
import { describeRecurrence, weekdayNames } from '../jobs/jobFormat';
import { draftOf } from './recurrenceTime';

/** When something is repeated, in the time zone of the user. */
export const recurrenceText = (recurrence: RecurringRecurrence) => {
  const { type, time, days } = draftOf(recurrence, format().utcOffset(new Date()));
  switch (type) {
    case 'interval':
      return describeRecurrence(recurrence);
    case 'daily':
      return t('recurring.dailyAt', { time });
    case 'weekdays':
      return t('recurring.weekdaysAt', { days: weekdayNames(days), time });
  }
};
