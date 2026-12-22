import { placeParts } from '../catalog/contentScope';
import type { CommentThread } from '@hyllahq/api-types/commentsContract';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { t } from '../i18n/i18n';

/** What a thread is about, in words: the record, or an attribute with its locale and scope. */
export const threadPlace = (
  thread: Pick<CommentThread, 'attribute_id' | 'locale' | 'catalog' | 'channel'>,
  attributes: readonly Attribute[],
  catalogs: readonly { code: string; label: string }[],
  channels: readonly { code: string; label: string }[],
  /** What to call the record itself; "The record" when not given */
  recordName?: string
) => {
  if (thread.attribute_id === null) return recordName ?? t('comments.theRecord');
  return [
    attributes.find(attribute => attribute.id === thread.attribute_id)?.label ??
      thread.attribute_id,
    ...placeParts(thread, catalogs, channels)
  ].join(' · ');
};
