import { format, t } from '../i18n/i18n';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A short "4 min ago" style age; dates older than a week are shown as the date. */
export const relativeTime = (iso: string, now: Date = new Date()): string => {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return '';
  const age = now.getTime() - then.getTime();
  if (age < MINUTE) return t('common.justNow');
  if (age < HOUR) return t('common.minutesAgo', { count: Math.floor(age / MINUTE) });
  if (age < DAY) return t('common.hoursAgo', { count: Math.floor(age / HOUR) });
  if (age < 2 * DAY) return t('common.yesterday');
  if (age < 7 * DAY) return t('common.daysAgo', { count: Math.floor(age / DAY) });
  return format().date(then);
};
