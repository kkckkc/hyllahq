import type { CommentThread } from '@hyllahq/api-types/commentsContract';
import { Button } from '@hyllahq/components/Button';
import { errorMessage } from '../attributes/attributeQueries';
import { relativeTime } from '../catalog/relativeTime';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { Avatar } from './Avatar';
import { CommentComposer } from './CommentComposer';
import styles from './Comments.module.css';
import { useReply, useSetFollowing, useSetResolved } from './commentQueries';
import { mentionSegments } from './mentionText';

/** The comments of a thread, with a reply field and resolving. */
export const CommentThreadView = ({
  thread,
  onCollapse,
  followControls = true
}: {
  thread: CommentThread;
  /** Offers to fold the thread up again */
  onCollapse?: () => void;
  /** Show who follows the thread and the button to follow it; off where the page does it */
  followControls?: boolean;
}) => {
  const workspace = useWorkspaceId();
  const reply = useReply(workspace, thread.id);
  const resolve = useSetResolved(workspace, thread.id);
  const follow = useSetFollowing(workspace, thread.id);
  const resolved = thread.resolved_at !== null;
  const collapse = onCollapse && (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      tone="neutral"
      className={styles.collapse}
      onClick={onCollapse}
    >
      {t('comments.collapse')}
    </Button>
  );

  const followButton = (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      tone="neutral"
      aria-pressed={thread.following}
      disabled={follow.isPending}
      onClick={() => follow.mutate(!thread.following)}
    >
      {thread.following ? t('comments.unfollow') : t('comments.follow')}
    </Button>
  );

  return (
    <div className={styles.thread}>
      <ol className={styles.comments}>
        {thread.comments.map(comment => (
          <li key={comment.id} className={styles.comment}>
            <Avatar name={comment.author?.name ?? null} />
            <div className={styles.commentText}>
              <div className={styles.meta}>
                <span className={styles.author}>
                  {comment.author?.name ?? t('comments.someone')}
                </span>{' '}
                · {relativeTime(comment.created_at)}
              </div>
              <p className={styles.body}>
                {mentionSegments(
                  comment.body,
                  comment.mentions.map(person => person.name)
                ).map((segment, index) =>
                  segment.mention ? (
                    // biome-ignore lint/suspicious/noArrayIndexKey: the segments of a text never move
                    <span key={index} className={styles.mention}>
                      {segment.text}
                    </span>
                  ) : (
                    segment.text
                  )
                )}
              </p>
            </div>
          </li>
        ))}
      </ol>
      {followControls && (
        <div className={styles.followers}>
          <span className={styles.meta}>
            {thread.followers.length === 0
              ? t('comments.noFollowers')
              : t('comments.followedBy', { names: thread.followers.map(f => f.name).join(', ') })}
          </span>
          {followButton}
        </div>
      )}
      {(resolve.error ?? follow.error) && (
        <p role="alert">{errorMessage(resolve.error ?? follow.error)}</p>
      )}
      {resolved ? (
        <div className={styles.buttons}>
          <Button
            type="button"
            size="sm"
            variant="outline"
            tone="neutral"
            disabled={resolve.isPending}
            onClick={() => resolve.mutate(false)}
          >
            {t('comments.reopen')}
          </Button>
          {collapse}
        </div>
      ) : (
        <CommentComposer
          entityId={thread.entity_id}
          attributeId={thread.attribute_id}
          locale={thread.locale}
          label={t('comments.reply')}
          submitLabel={t('comments.reply')}
          pending={reply.isPending}
          error={reply.error}
          actions={
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                tone="neutral"
                disabled={resolve.isPending}
                onClick={() => resolve.mutate(true)}
              >
                {`✓ ${t('comments.resolve')}`}
              </Button>
              {collapse}
            </>
          }
          onSubmit={(message, done) => reply.mutate(message, { onSuccess: done })}
        />
      )}
    </div>
  );
};
