import type { CommentThread } from '@hyllahq/api-types/commentsContract';

/** Which threads the panel shows: every one, those on the record, or those of an attribute. */
export type CommentSelection = 'all' | 'record' | (string & {});

/** The threads of an attribute are those at the value's own locale and channel. */
export const isAtValue = (
  thread: CommentThread,
  attributeId: string,
  cell: { locale: string; channel: string }
) =>
  thread.attribute_id === attributeId &&
  thread.locale === cell.locale &&
  thread.channel === cell.channel;

export const openCount = (threads: readonly CommentThread[]) =>
  threads.filter(thread => thread.resolved_at === null).length;
