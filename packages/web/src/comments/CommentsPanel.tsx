import { type ContentScope, scopeId, sharedScope } from '../catalog/contentScope';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { CommentThread } from '@hyllahq/api-types/commentsContract';
import { Button } from '@hyllahq/components/Button';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { CommentComposer } from './CommentComposer';
import styles from './Comments.module.css';
import { useStartThread } from './commentQueries';
import { CommentThreadView } from './CommentThreadView';
import { threadPlace } from './threadPlace';
import { type CommentSelection, isAtValue } from './threadSelection';

/** The discussions of a record, beside it. */
export const CommentsPanel = ({
  entityId,
  selection,
  threadId,
  threads,
  attributes,
  catalogs,
  channels,
  cellOf,
  onShow,
  onShowAll
}: {
  entityId: string;
  selection: CommentSelection;
  /** The thread to show even when it is resolved */
  threadId: string | undefined;
  threads: readonly CommentThread[];
  attributes: readonly Attribute[];
  catalogs: readonly { code: string; label: string }[];
  channels: readonly { code: string; label: string }[];
  /** The locale and scope at which an attribute is being edited */
  cellOf: (attribute: Attribute) => ContentScope & { locale: string };
  /** Goes to what a thread is about */
  onShow: (thread: CommentThread) => void;
  /** Back to every thread, from those of one attribute or the record */
  onShowAll: () => void;
}) => {
  const workspace = useWorkspaceId();
  const attribute = attributes.find(candidate => candidate.id === selection);
  const cell = attribute ? cellOf(attribute) : { locale: '*', ...sharedScope };
  const start = useStartThread(workspace, entityId, {
    attributeId: attribute?.id ?? null,
    ...cell
  });
  const shown = threads.filter(thread => {
    if (selection === 'all') return true;
    if (selection === 'record') return thread.attribute_id === null;
    return isAtValue(thread, selection, cell);
  });
  const open = shown.filter(thread => thread.resolved_at === null);
  const resolved = shown.filter(thread => thread.resolved_at !== null);
  const place = threadPlace(
    { attribute_id: attribute?.id ?? null, ...cell },
    attributes,
    catalogs,
    channels
  );

  const article = (thread: CommentThread) => (
    <article
      key={thread.id}
      className={styles.card}
      data-current={thread.id === threadId}
      aria-label={threadPlace(thread, attributes, catalogs, channels)}
    >
      {selection === 'all' && (
        <button type="button" className={styles.place} onClick={() => onShow(thread)}>
          {threadPlace(thread, attributes, catalogs, channels)}
        </button>
      )}
      <CommentThreadView thread={thread} />
    </article>
  );

  return (
    <aside className={styles.panel} aria-label={t('comments.title')}>
      <header className={styles.panelHead}>
        <div>
          <h2 className={styles.panelTitle}>{t('comments.title')}</h2>
          <div className={styles.meta}>
            {selection === 'all' ? t('comments.allThreads') : place}
          </div>
        </div>
        {selection !== 'all' && (
          <Button size="sm" variant="ghost" tone="neutral" onClick={onShowAll}>
            {t('comments.showAllThreads')}
          </Button>
        )}
      </header>
      {shown.length === 0 && <p className={styles.meta}>{t('comments.none')}</p>}
      {open.map(article)}
      {resolved.length > 0 && (
        <details open={resolved.some(thread => thread.id === threadId) || undefined}>
          <summary className={styles.meta}>
            {t('comments.resolvedThreads', { count: resolved.length })}
          </summary>
          {resolved.map(article)}
        </details>
      )}
      <CommentComposer
        // A draft belongs to what it was written about
        key={`${selection}:${cell.locale}:${scopeId(cell)}`}
        entityId={entityId}
        attributeId={attribute?.id ?? null}
        locale={cell.locale}
        label={t('comments.newThread', {
          place: attribute ? place : t('comments.theRecord')
        })}
        submitLabel={t('comments.comment')}
        pending={start.isPending}
        error={start.error}
        onSubmit={(message, done) => start.mutate(message, { onSuccess: done })}
      />
    </aside>
  );
};
