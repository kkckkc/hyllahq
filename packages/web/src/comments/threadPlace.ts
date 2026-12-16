import type { CommentThread } from '@hyllahq/api-types/commentsContract';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { t } from '../i18n/i18n';

/** What a thread is about, in words: the record, or an attribute with its locale and channel. */
export const threadPlace = (
  thread: Pick<CommentThread, 'attribute_id' | 'locale' | 'channel'>,
  attributes: readonly Attribute[],
  channels: readonly { code: string; label: string }[]
) => {
  if (thread.attribute_id === null) return t('comments.theRecord');
  return [
    attributes.find(attribute => attribute.id === thread.attribute_id)?.label ??
      thread.attribute_id,
    thread.locale === '*' ? null : thread.locale,
    thread.channel === '*'
      ? null
      : (channels.find(channel => channel.code === thread.channel)?.label ?? thread.channel)
  ]
    .filter(part => part !== null)
    .join(' · ');
};
