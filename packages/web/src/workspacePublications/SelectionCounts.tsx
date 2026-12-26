import type { PublicationSelectionInput } from '@hyllahq/api-types/workspacePublicationsContract';
import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { publicationsKey } from './publicationQueries';
import styles from './SharedWorkspaces.module.css';

/** How many records the selection would publish now, and what comes along with them. */
export const SelectionCounts = ({ selection }: { selection: PublicationSelectionInput }) => {
  const workspace = useWorkspaceId();
  const preview = useQuery({
    queryKey: [...publicationsKey(workspace), 'preview-selection', selection],
    queryFn: () => api.publications.previewSelection({ workspace, selection }),
    // It is of the records as they are now
    gcTime: 0,
    staleTime: 0,
    retry: false
  });
  const { data } = preview;
  if (preview.error) {
    return (
      <p className={styles.error} role="alert">
        {errorMessage(preview.error)}
      </p>
    );
  }
  return (
    <div role="status">
      {data === undefined ? (
        <p className={styles.muted}>{t('common.loading')}</p>
      ) : (
        <>
          <p>
            {selection.ids === undefined
              ? t('workspacePublications.matchesNow', { count: data.matched })
              : t('workspacePublications.namedNow', { count: data.matched })}{' '}
            {data.not_active > 0 &&
              t('workspacePublications.notActive', { count: data.not_active })}
          </p>
          <ul className={styles.list}>
            <li>{t('workspacePublications.relatives', { total: data.variant_relatives })}</li>
            {data.referenced !== null && (
              <li>{t('workspacePublications.referencedRecords', { total: data.referenced })}</li>
            )}
          </ul>
          {data.referenced === null && (
            <p className={styles.muted}>{t('workspacePublications.countedLater')}</p>
          )}
        </>
      )}
    </div>
  );
};
