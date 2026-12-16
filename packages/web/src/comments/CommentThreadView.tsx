import type { CommentThread } from '@hyllahq/api-types/commentsContract';
import { Button } from '@hyllahq/components/Button';
import { errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { CommentComposer } from './CommentComposer';
import styles from './Comments.module.css';
import { useReply, useSetResolved } from './commentQueries';
import { mentionSegments } from './mentionText';

/** The comments of a thread, with a reply field and resolving. */
export const CommentThreadView = ({ thread }: { thread: CommentThread }) => {
  const workspace = useWorkspaceId();
  const reply = useReply(workspace, thread.id);
  const resolve = useSetResolved(workspace, thread.id);
  const resolved = thread.resolved_at !== null;

  return (
    <div className={styles.thread}>
      <ol className={styles.comments}>
        {thread.comments.map(comment => (
          <li key={comment.id} className={styles.comment}>
            <div className={styles.meta}>
              <span className={styles.author}>{comment.author?.name ?? t('comments.someone')}</span>{' '}
              · {format().dateTime(comment.created_at)}
            </div>
            <p className={styles.body}>
              {mentionSegments(
                comment.body,
                comment.mentions.map(person => person.name)
              ).map((segment, index) =>
                segment.mention ? (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the segments of a text never move
                  <strong key={index}>{segment.text}</strong>
                ) : (
                  segment.text
                )
              )}
            </p>
          </li>
        ))}
      </ol>
      <div className={styles.status}>
        {resolved && (
          <span className={styles.meta}>
            {t('comments.resolvedBy', {
              name: thread.resolved_by?.name ?? t('comments.someone')
            })}
          </span>
        )}
        <Button
          size="sm"
          variant="ghost"
          tone="neutral"
          disabled={resolve.isPending}
          onClick={() => resolve.mutate(!resolved)}
        >
          {resolved ? t('comments.reopen') : t('comments.resolve')}
        </Button>
      </div>
      {resolve.error && <p role="alert">{errorMessage(resolve.error)}</p>}
      <CommentComposer
        entityId={thread.entity_id}
        attributeId={thread.attribute_id}
        locale={thread.locale}
        label={t('comments.reply')}
        submitLabel={t('comments.reply')}
        pending={reply.isPending}
        error={reply.error}
        onSubmit={(message, done) => reply.mutate(message, { onSuccess: done })}
      />
    </div>
  );
};
