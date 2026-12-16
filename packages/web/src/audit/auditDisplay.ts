import { format, t } from '../i18n/i18n';
import type { AuditEntry } from '@hyllahq/api-types/auditContract';

/** The day of an event in the user's time zone: Today, Yesterday, or the date. */
export const dayLabel = (iso: string, now: Date) => {
  const { date, dayKey, dayMonth, weekday } = format();
  const day = dayKey(iso);
  if (day === dayKey(now)) return t('common.today');
  if (day === dayKey(new Date(now.getTime() - 86_400_000))) return t('common.yesterday');
  const shown = day.slice(0, 4) === dayKey(now).slice(0, 4) ? dayMonth(iso) : date(iso);
  return `${weekday(iso, 'short')} ${shown}`;
};

/** The time of an event in the user's time zone, as hours and minutes. */
export const timeLabel = (iso: string) => format().time(iso);

/** Consecutive events of the same day, keeping their order. */
export const groupByDay = <T extends { created_at: string }>(entries: T[], now: Date) =>
  entries.reduce<{ day: string; entries: T[] }[]>((groups, entry) => {
    const day = dayLabel(entry.created_at, now);
    const last = groups.at(-1);
    if (last?.day === day) last.entries.push(entry);
    else groups.push({ day, entries: [entry] });
    return groups;
  }, []);

export type ActorKind = 'person' | 'token' | 'system';

/** Whether a person, an API token or the system made the change. */
export const actorKind = (entry: Pick<AuditEntry, 'actor' | 'source' | 'token'>): ActorKind =>
  entry.source === 'api-token' || entry.token !== null
    ? 'token'
    : entry.actor === null
      ? 'system'
      : 'person';
