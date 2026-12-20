import { catalogsQuery } from '../catalogs/catalogQueries';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { entityValuesQuery } from '../catalog/entityDetailQueries';
import { displayValue } from '../catalog/levelAttributes';
import { threadQuery } from '../comments/commentQueries';
import { CommentThreadView } from '../comments/CommentThreadView';
import { threadPlace } from '../comments/threadPlace';
import { channelsQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './NotificationsPage.module.css';

/** The thread a notification is about, with the value it discusses. */
export const CommentDetail = ({ threadId }: { threadId: string }) => {
  const workspace = useWorkspaceId();
  const thread = useQuery(threadQuery(workspace, threadId));
  const attributes = useQuery(attributesQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const data = thread.data;
  const values = useQuery({
    ...entityValuesQuery(workspace, data?.entity_id ?? '', data?.locale ?? '*', {
      catalog: data?.catalog ?? '*',
      channel: data?.channel ?? '*'
    }),
    enabled: data !== undefined && data.attribute_id !== null
  });

  if (thread.error) return <p role="alert">{errorMessage(thread.error)}</p>;
  if (!data) return null;
  const value = displayValue(
    values.data?.find(item => item.attribute_id === data.attribute_id)?.value
  );

  return (
    <>
      <p className={styles.meta}>
        {data.record_title} ·{' '}
        {threadPlace(data, attributes.data ?? [], catalogs.data ?? [], channels.data ?? [])}
      </p>
      {data.attribute_id !== null && values.data && (
        <blockquote className={styles.quote} aria-label={t('notifications.currentValue')}>
          {value === '' ? t('notifications.noValue') : value}
        </blockquote>
      )}
      <CommentThreadView thread={data} />
      <div className={styles.actions}>
        <Link
          to="/$workspace/catalog/$entityTypeId/$entityId"
          params={{
            workspace,
            entityTypeId: data.entity_type_id,
            entityId: data.entity_id
          }}
          search={{
            ...(data.locale === '*' ? {} : { locale: data.locale }),
            ...(data.channel === '*' ? {} : { channel: data.channel }),
            ...(data.attribute_id === null ? {} : { attribute: data.attribute_id }),
            comments: data.attribute_id ?? 'record',
            thread: data.id
          }}
        >
          {t('notifications.openInEditor')}
        </Link>
      </div>
    </>
  );
};
