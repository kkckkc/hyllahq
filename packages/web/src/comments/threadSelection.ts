import { type ContentScope, scopeId } from '../catalog/contentScope';
import type { CommentThread } from '@hyllahq/api-types/commentsContract';

/** Which threads the panel shows: every one, those on the record, or those of an attribute. */
export type CommentSelection = 'all' | 'record' | (string & {});

/** The threads of an attribute are those of the record at the value's own locale and scope. */
export const isAtValue = (
  thread: CommentThread,
  entityId: string,
  attributeId: string,
  cell: ContentScope & { locale: string }
) =>
  thread.entity_id === entityId &&
  thread.attribute_id === attributeId &&
  thread.locale === cell.locale &&
  scopeId(thread) === scopeId(cell);

export const openCount = (threads: readonly CommentThread[]) =>
  threads.filter(thread => thread.resolved_at === null).length;
