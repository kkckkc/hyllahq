import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { PublicationItem } from './PublicationItem';
import { publicationsQuery, subscriptionsQuery } from './publicationQueries';
import styles from './SharedWorkspaces.module.css';
import { SubscriptionItem } from './SubscriptionItem';

/** What this workspace publishes to other workspaces and receives from them. */
export const SharedWorkspacesPage = () => {
  const workspace = useWorkspaceId();
  const canPublish = useCan('data.view');
  const canReceive = useCan('data.edit');
  const publications = useQuery({ ...publicationsQuery(workspace), enabled: canPublish });
  const subscriptions = useQuery({ ...subscriptionsQuery(workspace), enabled: canReceive });
  const receivingId = useId();
  const publishingId = useId();

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.settings')}
        title={t('workspacePublications.title')}
        subtitle={t('workspacePublications.subtitle')}
      />
      {canReceive && (
        <section className={styles.section} aria-labelledby={receivingId}>
          <h2 id={receivingId}>{t('workspacePublications.receivingFrom')}</h2>
          {subscriptions.error && <p role="alert">{errorMessage(subscriptions.error)}</p>}
          {subscriptions.data?.length === 0 && (
            <p className={styles.muted}>{t('workspacePublications.noSubscriptions')}</p>
          )}
          {subscriptions.data?.map(subscription => (
            <SubscriptionItem key={subscription.id} subscription={subscription} />
          ))}
        </section>
      )}
      {canPublish && (
        <section className={styles.section} aria-labelledby={publishingId}>
          <h2 id={publishingId}>{t('workspacePublications.publishingTo')}</h2>
          {publications.error && <p role="alert">{errorMessage(publications.error)}</p>}
          {publications.data?.length === 0 && (
            <p className={styles.muted}>{t('workspacePublications.noPublications')}</p>
          )}
          {publications.data?.map(publication => (
            <PublicationItem key={publication.id} publication={publication} />
          ))}
        </section>
      )}
    </div>
  );
};
