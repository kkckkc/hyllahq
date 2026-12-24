import type { Preferences, UiLanguage } from './preferences';

/** The locale that words, such as month and weekday names, are taken from. */
const WORD_LOCALES: Record<UiLanguage, string> = { en: 'en-GB', sv: 'sv-SE' };

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** A date and time, or a day as `YYYY-MM-DD`, which is the same day in every time zone. */
export type DateValue = Date | string | number;

type Parts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

const two = (value: number) => String(value).padStart(2, '0');

export type Formatter = ReturnType<typeof createFormatter>;

/**
 * Writes dates and numbers the way one user wants them. The format decides the order and the
 * separators, the interface language the words, and the time zone which day and hour a moment is.
 */
export const createFormatter = ({ ui_language, time_zone, format_locale }: Preferences) => {
  const words = WORD_LOCALES[ui_language];
  const partsIn = (timeZone: string) =>
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hourCycle: 'h23'
    });
  const zoned = partsIn(time_zone);
  const utc = partsIn('UTC');
  const monthName = new Intl.DateTimeFormat(words, { month: 'short', timeZone: 'UTC' });
  const relativeFormat = new Intl.RelativeTimeFormat(words, { numeric: 'auto' });
  const listFormat = new Intl.ListFormat(words, { type: 'conjunction' });
  const plain = new Intl.NumberFormat(format_locale);

  const readParts = (format: Intl.DateTimeFormat, date: Date): Parts => {
    const found = Object.fromEntries(
      format.formatToParts(date).map(part => [part.type, Number(part.value)])
    );
    return found as unknown as Parts;
  };

  /** The calendar fields of a value: in the user's time zone, except for a day without a time. */
  const parts = (value: DateValue) =>
    readParts(typeof value === 'string' && DATE_ONLY.test(value) ? utc : zoned, new Date(value));

  const month = (number: number) => monthName.format(Date.UTC(2000, number - 1, 15));

  const writeDate = ({ year, month: m, day }: Parts) => {
    switch (format_locale) {
      case 'en-GB':
        return `${day} ${month(m)} ${year}`;
      case 'en-US':
        return `${month(m)} ${day}, ${year}`;
      case 'sv-SE':
        return `${year}-${two(m)}-${two(day)}`;
      case 'de-DE':
        return `${two(day)}.${two(m)}.${year}`;
    }
  };

  const writeTime = ({ hour, minute }: Parts) =>
    format_locale === 'en-US'
      ? `${hour % 12 === 0 ? 12 : hour % 12}:${two(minute)} ${hour < 12 ? 'AM' : 'PM'}`
      : `${two(hour)}:${two(minute)}`;

  const dayKey = (value: DateValue) => {
    const { year, month: m, day } = parts(value);
    return `${year}-${two(m)}-${two(day)}`;
  };

  /** How far the user's time zone is ahead of UTC at a moment. */
  const offsetAt = (time: number) => {
    const { year, month: m, day, hour, minute, second } = readParts(zoned, new Date(time));
    return Date.UTC(year, m - 1, day, hour, minute, second) - Math.floor(time / 1000) * 1000;
  };

  const startOfDay = (day: string) => {
    const midnight = Date.parse(`${day}T00:00:00Z`);
    // Twice, as the offset at the guess differs from the one at the answer when the clocks change
    const guess = midnight - offsetAt(midnight);
    return new Date(midnight - offsetAt(guess));
  };

  const number = (value: number, options?: Intl.NumberFormatOptions) =>
    options ? new Intl.NumberFormat(format_locale, options).format(value) : plain.format(value);

  const decimalSeparator =
    plain.formatToParts(1.5).find(part => part.type === 'decimal')?.value ?? '.';

  return {
    language: ui_language,
    timeZone: time_zone,
    formatLocale: format_locale,
    decimalSeparator,

    date: (value: DateValue) => writeDate(parts(value)),
    time: (value: DateValue) => writeTime(parts(value)),
    dateTime: (value: DateValue) => {
      const at = parts(value);
      const separator = format_locale === 'en-GB' || format_locale === 'en-US' ? ', ' : ' ';
      return `${writeDate(at)}${separator}${writeTime(at)}`;
    },
    /** A day and month without the year, for dates close to today. */
    dayMonth: (value: DateValue) => {
      const { month: m, day } = parts(value);
      if (format_locale === 'en-US') return `${month(m)} ${day}`;
      if (format_locale === 'de-DE') return `${two(day)}.${two(m)}.`;
      return `${day} ${month(m)}`;
    },
    weekday: (value: DateValue, width: 'long' | 'short' = 'long') => {
      const { year, month: m, day } = parts(value);
      return new Intl.DateTimeFormat(words, { weekday: width, timeZone: 'UTC' }).format(
        Date.UTC(year, m - 1, day)
      );
    },
    /** How many minutes the user's time zone is ahead of UTC at a moment. */
    utcOffset: (value: DateValue) => Math.round(offsetAt(new Date(value).getTime()) / 60_000),
    dayKey,
    hour: (value: DateValue) => parts(value).hour,
    startOfDay,
    endOfDay: (day: string) => {
      const next = new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
      return new Date(startOfDay(next).getTime() - 1);
    },
    relative: (value: number, unit: Intl.RelativeTimeFormatUnit) =>
      relativeFormat.format(value, unit),

    number,
    /** A share given as 0 to 100. */
    percent: (value: number) => number(value / 100, { style: 'percent' }),
    /** A decimal in its canonical form, such as a stored value, written without losing digits. */
    decimal: (value: string, options?: Intl.NumberFormatOptions) =>
      new Intl.NumberFormat(format_locale, { maximumFractionDigits: 20, ...options }).format(
        value as unknown as number
      ),
    list: (items: readonly string[]) => listFormat.format(items)
  };
};
