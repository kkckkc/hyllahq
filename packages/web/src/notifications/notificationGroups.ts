import type { Notification } from '@hyllahq/api-types/notificationsContract';

export const INBOX_FILTERS = [
  'all',
  'comments',
  'changes',
  'conflicts',
  'tasks',
  'system'
] as const;
export type InboxFilter = (typeof INBOX_FILTERS)[number];

/** What waits for the user in the inbox, besides what they have been told. */
export type ActionKind = 'change' | 'conflict' | 'task';

/** The filters that list a kind of action; `changes` also lists the notifications about changes. */
export const FILTER_OF_ACTION: Record<ActionKind, Exclude<InboxFilter, 'all'>> = {
  change: 'changes',
  conflict: 'conflicts',
  task: 'tasks'
};

export const showsAction = (filter: InboxFilter, kind: ActionKind) =>
  filter === 'all' || FILTER_OF_ACTION[kind] === filter;

export const showsNotification = (filter: InboxFilter, kind: Notification['kind']) =>
  filter === 'all' || filterOf(kind) === filter;

export const filterOf = (
  kind: Notification['kind']
): Extract<InboxFilter, 'comments' | 'changes' | 'system'> =>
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
