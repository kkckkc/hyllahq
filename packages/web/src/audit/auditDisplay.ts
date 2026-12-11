import type { AuditEntry } from '@hyllahq/api-types/auditContract';

const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

/** The day of an event in local time: Today, Yesterday, or the date. */
export const dayLabel = (iso: string, now: Date) => {
  const date = new Date(iso);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dayKey(date) === dayKey(now)) return 'Today';
  if (dayKey(date) === dayKey(yesterday)) return 'Yesterday';
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' })
  });
};

/** The time of an event in local time, as hours and minutes. */
export const timeLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit'
  });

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
export const actorKind = (entry: Pick<AuditEntry, 'actor' | 'source'>): ActorKind =>
  entry.source === 'api-token' ? 'token' : entry.actor === null ? 'system' : 'person';
