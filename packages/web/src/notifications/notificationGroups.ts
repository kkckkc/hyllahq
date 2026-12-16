import type { Notification } from '@hyllahq/api-types/notificationsContract';

export const INBOX_FILTERS = ['all', 'comments', 'changes', 'system'] as const;
export type InboxFilter = (typeof INBOX_FILTERS)[number];

export const filterOf = (kind: Notification['kind']): Exclude<InboxFilter, 'all'> =>
  kind.startsWith('comment.') ? 'comments' : kind.startsWith('change.') ? 'changes' : 'system';

/** Keeps the order, and starts a group whenever the day changes. */
export const byDay = <T extends { created_at: string }>(
  items: readonly T[],
  dayOf: (at: string) => string
) => {
  const days: { day: string; items: T[] }[] = [];
  for (const item of items) {
    const day = dayOf(item.created_at);
    const last = days.at(-1);
    if (last?.day === day) last.items.push(item);
    else days.push({ day, items: [item] });
  }
  return days;
};
