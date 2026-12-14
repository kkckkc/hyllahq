import { format, t } from '../i18n/i18n';

const UNITS = [
  ['day', 86400],
  ['hour', 3600],
  ['minute', 60]
] as const;

/** How long ago something happened, such as `3 hours ago`. */
export const ago = (value: string) => {
  const seconds = Math.round((new Date(value).getTime() - Date.now()) / 1000);
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return format().relative(Math.round(seconds / size), unit);
  }
  return t('settings.justNow');
};
