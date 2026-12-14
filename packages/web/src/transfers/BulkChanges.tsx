import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { transfersKey } from './transferQueries';
import styles from './TransfersPage.module.css';

const textOf = (value: unknown) => {
  if (value === null || value === undefined || value === '') return '—';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
};

/** The values a bulk action, or an undo of one, changed, a page at a time. */
export const BulkChanges = ({ id, changed }: { id: string; changed: number }) => {
  const workspace = useWorkspaceId();
  const attributes = useQuery(attributesQuery(workspace));
  const changes = useInfiniteQuery({
    // The changed count grows while the run is going
    queryKey: [...transfersKey(workspace), 'changes', id, changed],
    queryFn: ({ pageParam }) =>
      api.bulkActions.changes({ workspace, id, ...(pageParam ? { after: pageParam } : {}) }),
    initialPageParam: '',
    getNextPageParam: page => page.next ?? undefined
  });
  const items = changes.data?.pages.flatMap(page => page.items) ?? [];
  const labelOf = (attributeId: string) =>
    attributes.data?.find(attribute => attribute.id === attributeId)?.label ?? attributeId;

  return (
    <section className={styles.errors} aria-labelledby="run-changes">
      <h3 id="run-changes" className={styles.sectionTitle}>
        {t('common.changes')}
      </h3>
      {changes.error && <p role="alert">{errorMessage(changes.error)}</p>}
      {changes.data && items.length === 0 && (
        <p className={styles.muted}>{t('transfers.noChanges')}</p>
      )}
      <ul className={styles.errorList}>
        {items.map(change => (
          <li
            key={`${change.entity_id}:${change.attribute_id}:${change.locale}:${change.channel}`}
            className={styles.recordError}
          >
            <span className={styles.errorRef}>
              <span>{change.title}</span>
              <span className={styles.mono}>
                {[labelOf(change.attribute_id), change.locale, change.channel]
                  .filter(part => part !== '*')
                  .join(' · ')}
              </span>
            </span>
            <span>
              <del className={styles.muted}>{textOf(change.before)}</del> {textOf(change.after)}
            </span>
          </li>
        ))}
      </ul>
      {changes.hasNextPage && (
        <Button
          size="sm"
          variant="ghost"
          tone="neutral"
          disabled={changes.isFetchingNextPage}
          onClick={() => void changes.fetchNextPage()}
        >
          {t('transfers.showMore')}
        </Button>
      )}
    </section>
  );
};
